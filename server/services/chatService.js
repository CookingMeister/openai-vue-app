import axios from 'axios'

import { DEFAULT_EMBEDDER, getEmbedder } from '../config/embeddings.js'
import { getModel, DEFAULT_MODEL_KEY, MODELS } from '../config/models.js'
import { MAX_SYSTEM_PROMPT_CHARS, readSampling } from '../config/personas.js'
import { APP_RULES, BUILT_IN_PERSONAS } from '../config/systemPrompt.js'
import { contextInstructions, describeSources, webInstructions } from '../config/contextInstructions.js'
import {
    generationOptions,
    readToolMessages,
    streamOllama,
    toPlainTool,
    validSelection,
    validThinking,
} from './ollama.js'
import {
    readCompatibleToolMessages,
    streamCompatible,
    validCompatibleSelection,
} from './openaiCompatible.js'
import { sanitizeHistoryForOpenAI } from '../utils/history.js'

const RESPONSES_URL = 'https://api.openai.com/v1/responses'

// The document index lives in the browser's IndexedDB, so this tool cannot be
// executed here. The definition is declared server-side (the client must not
// get to invent tools), the model's call is streamed back, and the client runs
// the search and returns the output on a follow-up request.
const SEARCH_DOCUMENTS_TOOL = {
    type: 'function',
    name: 'search_documents',
    description:
        "Searches the user's own uploaded and embedded documents by meaning, not keywords, and returns the matching passages with their source file, chunk index and similarity score. The most relevant passages for the user's message are usually already supplied as context, so reach for this when that context is thin, absent, or does not answer the question -- and search again with different wording if the first attempt returns nothing. Returns `found` (how many passages matched), `snippets` (their citations) and `context` (the passage text). A `found` of 0 with a `note` means the search ran fine and simply matched nothing; read the note before retrying. Results are the top-k most similar passages, not an exhaustive scan -- absence from results does not prove absence from the document, so say that rather than asserting something is not present. Searches only what the user has embedded and enabled -- it cannot reach the public internet or any file the user has not added.",
    parameters: {
        type: 'object',
        properties: {
            query: {
                type: 'string',
                description:
                    'What to look for, phrased as the meaning you want to find rather than bare keywords.',
            },
            sources: {
                type: ['array', 'null'],
                items: { type: 'string' },
                description:
                    'File names to restrict the search to, or null to search everything the user has enabled.',
            },
            top_k: {
                type: ['integer', 'null'],
                description: 'How many passages to return (1-20), or null for the configured default.',
            },
        },
        required: ['query', 'sources', 'top_k'],
        additionalProperties: false,
    },
    strict: true,
}

// For local models only: OpenAI has a web search of its own. The client runs
// these too, through /api/web, so that a turn has one tool loop.
const WEB_TOOLS = [
    {
        name: 'web_search',
        description:
            'Searches the public web and returns the best matching pages, each with an [id], title, URL, date and a short extract. Use it for recent events, facts that may have changed, and anything you are not certain of.',
        parameters: {
            properties: {
                query: {
                    type: 'string',
                    description:
                        'What to look for, as a full description rather than bare keywords. It must make sense without the conversation.',
                },
            },
        },
    },
    {
        name: 'read_web_page',
        description:
            'Opens one web page and returns its text. Only works for a URL returned by web_search or written by the user. Use it when an extract is not enough to answer.',
        parameters: {
            properties: {
                url: { type: 'string', description: 'The URL, exactly as it was given.' },
            },
        },
    },
]

// The client picks a reasoning effort, but it does not get to decide whether
// the model accepts one. Sending `reasoning` to a model without reasoning
// options is a 400, and sending an effort outside the model's own list is a
// 400 too -- so the level is re-validated here against the same registry the
// client read, and silently dropped if it does not belong.
const resolveReasoning = (modelKey, requested) => {
    const options = getModel(modelKey).reasoningOptions

    if (!Array.isArray(options) || options.length === 0) return null

    // 'none' maps to 'minimal' on models whose lowest level is minimal, matching
    // the client.
    if (requested === 'none' && options.includes('minimal')) return 'minimal'
    if (requested && options.includes(requested)) return requested

    const fallback = getModel(modelKey).defaultReasoning
    if (fallback && options.includes(fallback)) return fallback

    return options[0]
}

// Enough to recognise a document by, without a long list filling a small context.
const MAX_SOURCE_NAMES = 30
const MAX_SOURCE_NAME_LENGTH = 120

const cleanSourceNames = (sources) =>
    (Array.isArray(sources) ? sources : [])
        .filter((name) => typeof name === 'string' && name.trim())
        .slice(0, MAX_SOURCE_NAMES)
        .map((name) => name.replace(/\s+/g, ' ').trim().slice(0, MAX_SOURCE_NAME_LENGTH))

const describeUploaded = ({ docContext = '', docName = '' }) =>
    docContext.trim()
        ? `### Uploaded Document (Background Context):
**File:** ${docName || 'Document'}

${docContext}

`
        : ''

// The app's rules, then the persona, which can be empty. The first of the built-in ones
// is used when the client names none. Null when it is not usable.
const readSystemPrompt = (persona = BUILT_IN_PERSONAS[0].prompt) =>
    typeof persona === 'string' && persona.length <= MAX_SYSTEM_PROMPT_CHARS
        ? [APP_RULES, persona.trim()].filter(Boolean).join('\n\n')
        : null

// What this turn adds to the request: how to search the web, which documents can
// be searched, how to use the text supplied, then that text. Often empty.
const buildContext = ({
    docContext = '',
    docName = '',
    ragContext = '',
    documentSources = [],
    canSearch = false,
    canSearchWeb = false,
    documentIsApart = false,
    embeddingProvider,
}) => {
    const names = cleanSourceNames(documentSources)
    const sources = [
        ...(canSearchWeb ? [webInstructions(new Date().toLocaleDateString('en-CA'))] : []),
        ...(names.length ? [describeSources(names, canSearch)] : []),
    ]
    const hasDoc = !!docContext.trim()
    const hasRag = !!ragContext.trim()

    if (!hasDoc && !hasRag) return sources

    let content = documentIsApart ? '' : describeUploaded({ docContext, docName })

    if (hasRag) {
        content += `### Retrieved Snippets (Ranked by Relevance, from Vector Database):
${ragContext}
`
    }

    const { weakScore } = getEmbedder(embeddingProvider) ?? getEmbedder(DEFAULT_EMBEDDER)
    return [...sources, contextInstructions({ hasDoc, hasRag, canSearch, weakScore }), content]
}

// Holds back the trailing user turn, if that is what it is.
const splitTail = (input) => {
    const history = [...input]
    const tail = history.at(-1)?.role === 'user' ? history.pop() : null

    return { history, tail }
}

// The Responses API takes images as parts of the message.
const toResponsesMessage = ({ images, ...message }) =>
    images
        ? {
              ...message,
              content: [
                  { type: 'input_text', text: message.content },
                  ...images.map((url) => ({ type: 'input_image', image_url: url, detail: 'auto' })),
              ],
          }
        : message

// Assembles the final input: system prompt, history, then the retrieved
// context, then the user's current message.
//
// Order matters for prompt caching. Everything stable goes first so the cached
// prefix survives from turn to turn; the doc/RAG block changes every turn and
// would invalidate the cache for anything placed after it. The current prompt
// is held back so it sits directly beside the context that was retrieved for
// it.
//
// The client sends the text of a persona, never a system message, so there is exactly
// one, it is always first, and it always has the app's own rules.
const buildInput = (input, context, systemPrompt) => {
    const { history, tail } = splitTail(input.map(toResponsesMessage))

    return [
        { role: 'system', content: systemPrompt },
        ...history,
        ...buildContext(context).map((content) => ({ role: 'system', content })),
        ...(tail ? [tail] : []),
    ]
}

// Same order for a local model, but the context travels inside the user's message.
// Many local chat templates only honour a system message in first place: later
// ones are dropped, or rejected outright.
//
// An uploaded file goes into that system message instead. It is the same every
// turn and can fill most of the context, so a server has to be able to reuse what
// it has read of it. Ollama reuses a prompt up to the first difference, and Strata
// keeps the state after the system message. Beside the question, which moves, the
// whole file would be read again for every message.
const buildLocalMessages = (input, context, systemPrompt) => {
    const { history, tail } = splitTail(input)
    const blocks = buildContext({ ...context, documentIsApart: true })

    const question = blocks.length && tail ? `### User query:\n${tail.content}` : tail?.content
    const content = [...blocks, question].filter(Boolean).join('\n\n')
    const system = [systemPrompt, describeUploaded(context).trim()].filter(Boolean).join('\n\n')

    return [
        { role: 'system', content: system },
        ...history,
        ...(content ? [{ ...tail, role: 'user', content }] : []),
    ]
}

const buildPayload = ({
    modelKey,
    input,
    reasoning,
    useWebSearch,
    enableDocumentSearch = false,
    conversationId,
    metadata,
    previousResponseId = null,
    docContext = '',
    docName = '',
    ragContext = '',
    documentSources = [],
    embeddingProvider,
    systemPrompt = readSystemPrompt(),
}) => {
    const key = MODELS[modelKey] ? modelKey : DEFAULT_MODEL_KEY
    const cfg = getModel(key)

    // A continuation round sends raw function_call_output items, which are not
    // conversation messages: sanitizing them away or prepending a second system
    // prompt would both break the round.
    const resolvedInput = previousResponseId
        ? input
        : buildInput(
              sanitizeHistoryForOpenAI(input),
              {
                  docContext,
                  docName,
                  ragContext,
                  documentSources,
                  canSearch: enableDocumentSearch,
                  embeddingProvider,
              },
              systemPrompt,
          )

    const payload = {
        model: cfg.id,
        [cfg.tokenField]: cfg.defaultMax,
        input: resolvedInput,
        stream: true,
    }

    const effort = resolveReasoning(key, reasoning)
    if (effort) {
        payload.reasoning = { effort }
    }

    // Routes repeat turns of the same conversation to the same prompt cache,
    // which is what makes a stable history prefix actually pay off.
    if (conversationId) {
        payload.prompt_cache_key = String(conversationId)
    }

    // A tool round continues an existing response: the model already holds the
    // context, so `input` carries only the function_call_output items.
    if (previousResponseId) {
        payload.previous_response_id = previousResponseId
    }

    const tools = []

    if (useWebSearch) {
        tools.push({ type: 'web_search' })
    }

    // Only advertised when the user actually has something embedded; offering
    // a search over an empty index just invites the model to call it and be
    // told there is nothing there.
    if (enableDocumentSearch) {
        tools.push(SEARCH_DOCUMENTS_TOOL)
    }

    if (tools.length > 0) {
        payload.tools = tools
        payload.tool_choice = 'auto'
    }

    if (metadata) {
        payload.metadata = {
            type: metadata.type || 'default',
            hasDoc: String(!!metadata.hasDoc),
            hasRag: String(!!metadata.hasRag),
        }
    }

    return payload
}

// Anything that cannot be done is refused rather than dropped, so a request never
// quietly does less than was asked, and nothing falls back to OpenAI.
const streamLocalChat = async (req, res, { systemPrompt, sampling }) => {
    const {
        provider,
        modelKey,
        input,
        ollamaBudget,
        think,
        previousResponseId,
        useWebSearch,
        enableDocumentSearch,
        toolMessages,
        docContext,
        docName,
        ragContext,
        documentSources,
        embeddingProvider,
    } = req.body

    const compatible = validCompatibleSelection(provider, modelKey)

    if ((!compatible && !validSelection(provider, modelKey)) || previousResponseId) {
        res.status(400).json({ error: 'Select an available model.' })
        return
    }

    const canSearchWeb = useWebSearch === true

    const options = generationOptions(ollamaBudget)
    if (!options || (compatible && options.num_ctx)) {
        res.status(400).json({ error: 'Invalid token budget. Check Connections.' })
        return
    }

    if (!validThinking(think)) {
        res.status(400).json({ error: 'Invalid thinking setting. Choose it again in the model menu.' })
        return
    }

    const rounds = compatible
        ? readCompatibleToolMessages(toolMessages)
        : readToolMessages(toolMessages)
    if (!rounds) {
        res.status(400).json({ error: 'Invalid tool results. Send the message again.' })
        return
    }

    // Tool-trace items are Responses API shapes that these servers do not understand.
    const history = sanitizeHistoryForOpenAI(input).filter((m) =>
        ['user', 'assistant', 'system'].includes(m.role),
    )
    const messagesFor = (canSearch) => [
        ...buildLocalMessages(
            history,
            { docContext, docName, ragContext, documentSources, embeddingProvider, canSearch, canSearchWeb },
            systemPrompt,
        ),
        ...rounds,
    ]
    const canSearch = enableDocumentSearch === true
    const offered = [...(canSearch ? [SEARCH_DOCUMENTS_TOOL] : []), ...(canSearchWeb ? WEB_TOOLS : [])]
    const turn = {
        provider,
        model: modelKey,
        messages: messagesFor(canSearch),
        think,
        tools: offered.length ? offered.map(toPlainTool) : undefined,
    }

    if (compatible) {
        await streamCompatible(res, { ...turn, sampling, maxTokens: options.num_predict })
        return
    }

    await streamOllama(res, {
        ...turn,
        options: { ...options, ...sampling },
        // Documents were already searched once for this question, so a model without
        // tools can still use them. It has no way at all to search the web.
        messagesWithoutTools: canSearchWeb ? null : messagesFor(false),
    })
}

const streamChatCompletion = async (req, res) => {
    const {
        provider = 'openai',
        modelKey = DEFAULT_MODEL_KEY,
        input = [],
        reasoning = null,
        useWebSearch = false,
        enableDocumentSearch = false,
        conversationId = null,
        metadata = null,
        previousResponseId = null,
        docContext = '',
        docName = '',
        ragContext = '',
        documentSources = [],
        embeddingProvider,
    } = req.body || {}

    if (!Array.isArray(input) || input.length === 0) {
        res.status(400).json({ error: 'input must be a non-empty array' })
        return
    }

    const systemPrompt = readSystemPrompt(req.body.systemPrompt)
    const sampling = readSampling(req.body.sampling)
    if (systemPrompt === null || !sampling) {
        res.status(400).json({ error: 'Invalid persona. Check its settings and save it again.' })
        return
    }

    if (provider !== 'openai') {
        await streamLocalChat(req, res, { systemPrompt, sampling })
        return
    }

    if (!process.env.OPENAI_API_KEY) {
        res.status(500).json({ error: 'OPENAI_API_KEY is not configured' })
        return
    }

    const payload = buildPayload({
        modelKey,
        input,
        reasoning,
        useWebSearch,
        enableDocumentSearch,
        conversationId,
        metadata,
        previousResponseId,
        docContext,
        docName,
        ragContext,
        documentSources,
        embeddingProvider,
        systemPrompt,
    })

    // The browser aborts by dropping the connection. Without this the upstream
    // request keeps streaming into a dead socket and we keep paying for tokens
    // nobody will ever see.
    const controller = new AbortController()
    let clientGone = false

    const onClose = () => {
        clientGone = true
        controller.abort()
    }

    res.on('close', onClose)

    try {
        const response = await axios({
            method: 'post',
            url: RESPONSES_URL,
            data: payload,
            headers: {
                Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
                'Content-Type': 'application/json',
            },
            responseType: 'stream',
            signal: controller.signal,
            // Images are far larger than text.
            maxBodyLength: Infinity,
            // Read errors ourselves instead of letting axios throw on a stream
            // we cannot inspect.
            validateStatus: () => true,
        })

        if (response.status >= 400) {
            const body = await readStream(response.data)
            res.removeListener('close', onClose)
            res.status(response.status).json({
                error: parseUpstreamError(body, response.status),
            })
            return
        }

        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('Connection', 'keep-alive')
        // Without this an nginx or similar in front of the app buffers the
        // whole stream and the client sees one burst at the end.
        res.setHeader('X-Accel-Buffering', 'no')
        res.flushHeaders?.()

        response.data.on('data', (chunk) => res.write(chunk))
        response.data.on('end', () => res.end())
        response.data.on('error', (err) => {
            if (!clientGone) {
                console.error('Upstream stream error:', err.message)
            }
            res.end()
        })
    } catch (err) {
        res.removeListener('close', onClose)

        // An abort here is the client hanging up, not a failure.
        if (clientGone || err.name === 'CanceledError' || err.name === 'AbortError') {
            res.end()
            return
        }

        throw err
    }
}

const readStream = (stream) =>
    new Promise((resolve) => {
        let data = ''
        stream.on('data', (chunk) => {
            data += chunk.toString()
        })
        stream.on('end', () => resolve(data))
        stream.on('error', () => resolve(data))
    })

const parseUpstreamError = (body, status) => {
    try {
        return JSON.parse(body)?.error?.message || `OpenAI request failed (${status})`
    } catch {
        return body?.slice(0, 500) || `OpenAI request failed (${status})`
    }
}

export default { streamChatCompletion, buildPayload, resolveReasoning }
