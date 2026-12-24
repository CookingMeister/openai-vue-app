import { closedSignal } from '../utils/closedSignal.js'
import { asksAboutImages, withoutImages } from '../utils/history.js'
import {
    FIRST_DATA_TIMEOUT_MS,
    ProviderError,
    newCallId,
    readLines,
    streamAnswer,
} from './localStream.js'

// Client for servers that speak OpenAI's chat completions API, such as Strata:
// discovery, streaming chat and titles. They are not used through the same code
// as OpenAI itself, which is called through its newer Responses API.

const DISCOVERY_TIMEOUT_MS = 8000
const TITLE_TIMEOUT_MS = 60000
const TITLE_MAX_TOKENS = 64

// Read from the environment on each call because dotenv.config() runs after this
// module is loaded. The browser can select a profile, never a URL, and never
// learns whether there is a key.
export const compatibleProfiles = () =>
    [
        {
            id: 'strata',
            label: 'Strata',
            url: process.env.STRATA_REMOTE_URL,
            key: process.env.STRATA_REMOTE_API_KEY,
            keyName: 'STRATA_REMOTE_API_KEY',
        },
    ].filter((p) => p.url)

const findProfile = (provider) => compatibleProfiles().find((p) => p.id === provider)

export const isCompatible = (provider) => !!findProfile(provider)

// --- Requests ---

// How Strata refuses an image when it was started without the file that reads them. It
// does not say so beforehand.
const needsProjector = (reason) => /--mmproj/.test(reason)

// What the user can do something about, recognised by the server's own wording.
// Anything else it says stays out of the answer.
const explainReason = ({ label }, reason) => {
    // Strata's "loading <model>: <cause>". First, as the cause can be any of the others.
    if (/"loading [^"]+: /.test(reason)) {
        return `${label} could not load this model. Check its logs, or choose another model.`
    }
    if (/prompt is too long|context (size|length|window)/i.test(reason)) {
        return `This chat is too long for the context ${label} was started with. Start a new chat, or attach less.`
    }
    if (needsProjector(reason)) {
        return `This model cannot see images, as ${label} runs without a projector (--mmproj). Choose another model, or ask without the image.`
    }
    if (/out of memory/i.test(reason)) {
        return `${label} ran out of memory. Try again, or use a shorter question.`
    }
    return null
}

const explainStatus = ({ label, keyName }, status) => {
    if (status === 401 || status === 403) {
        return `${label} did not accept the API key. Check ${keyName} in server/.env and restart the backend.`
    }
    if (status === 413) {
        return `This question is too large for ${label}. Attach fewer images, or raise the largest request it accepts (--max-body).`
    }
    if (status === 429 || status === 503) {
        return `${label} is busy or still loading a model. Try again in a moment.`
    }
    return `${label} returned HTTP ${status}. Check its address and logs.`
}

const request = async (profile, path, body, signal) => {
    const base = profile.url.replace(/\/+$/, '').replace(/\/v1$/, '')

    const response = await fetch(`${base}/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        // The key must not follow a redirect to somewhere else.
        redirect: 'error',
        signal,
        headers: {
            'Content-Type': 'application/json',
            ...(profile.key ? { Authorization: `Bearer ${profile.key}` } : {}),
        },
        body: JSON.stringify(body),
    })

    if (!response.ok) {
        const reason = await response.text().catch(() => '')
        const error = new ProviderError(
            explainReason(profile, reason) ?? explainStatus(profile, response.status),
        )
        error.imagesUnsupported = response.status === 400 && needsProjector(reason)
        throw error
    }

    return response
}

// --- Models ---

const contextSize = (n) => (Number.isSafeInteger(n) && n > 0 ? n : null)

const isModelId = (id) =>
    typeof id === 'string' && id.length > 0 && id.length <= 256 && !/\s/.test(id)

export const validCompatibleSelection = (provider, model) =>
    isCompatible(provider) && isModelId(model)

// The client's words for thinking: false is off, and a level goes by its name.
const toThinkingValue = (effort) => (effort === 'off' || effort === 'none' ? false : effort)

// Strata describes the loaded model under `meta`, without a context until loading
// has finished. With an administrator's key it also lists the models it could load
// instead, which have no `meta`.
const listModels = async (profile, signal) => {
    const response = await request(profile, 'models', undefined, signal)
    const { data } = await response.json()

    return data
        .filter((m) => isModelId(m?.id))
        .map(({ id, meta }) => {
            const efforts = Array.isArray(meta?.reasoning_effort)
                ? meta.reasoning_effort.filter((e) => typeof e === 'string' && /^[\w-]{1,32}$/.test(e))
                : []

            return {
                id,
                loaded: !!contextSize(meta?.n_ctx),
                context: contextSize(meta?.n_ctx),
                details: {
                    configuredContext: contextSize(meta?.n_ctx),
                    maxContext: contextSize(meta?.n_ctx_train),
                    thinking: efforts.length ? true : null,
                    thinkingValues: efforts.length ? efforts.map(toThinkingValue) : null,
                    thinkingDefault: null,
                },
            }
        })
}

// Whether the server says that this model would have to be loaded first. One that
// describes none of its models says nothing about it.
const needsLoading = (models, model) => !model.loaded && models.some((m) => m.loaded)

// What is known about the loaded model, which is all the server describes.
const describeLoaded = (models) => {
    const loaded = models.filter((m) => m.loaded)

    return {
        running: loaded.map(({ id, context }) => ({ name: id, contextWindow: context })),
        details: Object.fromEntries(loaded.map(({ id, details }) => [id, details])),
    }
}

// Runs one request of the Connections dialog or the model menu. `prepare` is for
// what has to happen before the models are listed.
const answerWith = async (req, res, describe, prepare) => {
    const profile = findProfile(req.params.provider)

    if (!profile) {
        res.status(400).json({ error: 'Unknown profile' })
        return
    }

    try {
        const closed = closedSignal(res)
        await prepare?.(profile, closed)

        const signal = AbortSignal.any([closed, AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)])
        const answer = describe(await listModels(profile, signal), profile)

        res.setHeader('Cache-Control', 'no-store')
        res.json(answer)
    } catch (err) {
        const error =
            err instanceof ProviderError
                ? err.message
                : `Cannot list models. Check the ${profile.label} server and URL.`
        // Lets the client offer to load the model.
        res.status(502).json({ error, ...(err.needsLoading ? { needsLoading: true } : {}) })
    }
}

// The list already says all there is to know about a model, so it is passed on
// rather than left for an inspection.
export const discoverCompatible = (req, res) =>
    answerWith(req, res, (models) => ({
        models: models.map((m) => m.id),
        ...describeLoaded(models),
    }))

export const readCompatibleRunning = (req, res) => answerWith(req, res, describeLoaded)

// Loads a model ahead of a question, to find out its context. A question is what
// makes the server load one, so this asks for the shortest possible answer.
export const loadCompatible = (req, res) =>
    answerWith(req, res, describeLoaded, async (profile, closed) => {
        const response = await ask(
            profile,
            {
                model: req.body?.model,
                messages: [{ role: 'user', content: 'Hi' }],
                think: false,
                maxTokens: 1,
                stream: false,
            },
            AbortSignal.any([closed, AbortSignal.timeout(FIRST_DATA_TIMEOUT_MS)]),
        )
        await response.json()
    })

export const inspectCompatible = (req, res) =>
    answerWith(req, res, (models, { label }) => {
        const model = models.find((m) => m.id === req.body?.model)
        if (!model) throw new ProviderError(`${label} does not have this model.`)
        if (needsLoading(models, model)) {
            const error = new ProviderError(
                `${label} only describes a model that is loaded, and this one is not.`,
            )
            throw Object.assign(error, { needsLoading: true })
        }
        return model.details
    })

// Strata answers with whatever is loaded when it does not know a model, and ignores
// a thinking level it does not have. Both without a word, so they are checked first.
// The levels of a model that is not loaded are unknown and cannot be checked. The
// check does not wait in the queue.
const checkSelection = async (profile, { model, think, onlyIfLoaded }, signal) => {
    const models = await listModels(
        profile,
        AbortSignal.any([signal, AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)]),
    )
    const found = models.find((m) => m.id === model)

    if (!found) {
        throw new ProviderError(
            `${profile.label} no longer offers ${model}. Choose a model again in the model menu.`,
        )
    }

    if (onlyIfLoaded && needsLoading(models, found)) {
        throw new ProviderError(`${model} is no longer loaded.`)
    }

    const levels = found.details.thinkingValues
    if (typeof think === 'string' && levels && !levels.includes(think)) {
        throw new ProviderError(
            `${model} has no thinking level "${think}". Choose one again in the model menu.`,
        )
    }
}

// --- Generation ---

// Left out when the user made no choice, so the server's own default holds.
const thinkingOptions = (think) => {
    if (think === undefined) return {}
    if (think === true) return { chat_template_kwargs: { enable_thinking: true } }
    return { reasoning_effort: think || 'none' }
}

// Naming a model that is not loaded makes the server load it, in place of the one
// that everyone else is using.
const ask = async (profile, { model, think, maxTokens, onlyIfLoaded, ...body }, signal) => {
    await checkSelection(profile, { model, think, onlyIfLoaded }, signal)

    return request(
        profile,
        'chat/completions',
        { model, max_tokens: maxTokens, ...thinkingOptions(think), ...body },
        signal,
    )
}

export const compatibleTitle = async (provider, model, messages) => {
    const response = await ask(
        findProfile(provider),
        {
            model,
            messages,
            think: false,
            maxTokens: TITLE_MAX_TOKENS,
            stream: false,
            // Not worth switching models for, if someone has in the meantime.
            onlyIfLoaded: true,
        },
        AbortSignal.timeout(TITLE_TIMEOUT_MS),
    )

    return (await response.json()).choices?.[0]?.message?.content
}

const isToolCall = (call) =>
    typeof call?.id === 'string' &&
    typeof call.function?.name === 'string' &&
    typeof call.function.arguments === 'string'

// The server keeps nothing between requests, so the client sends back every tool
// round of the turn: the model's own message, then one result per call.
// Returns null when they are not in that shape.
export const readCompatibleToolMessages = (messages = []) => {
    if (!Array.isArray(messages)) return null

    const rounds = []

    for (const m of messages) {
        if (typeof m?.content !== 'string') return null

        if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.every(isToolCall)) {
            rounds.push({
                role: 'assistant',
                content: m.content,
                // Reasoning models expect to see why they made the call.
                ...(typeof m.thinking === 'string' ? { reasoning_content: m.thinking } : {}),
                tool_calls: m.tool_calls.map(({ id, function: { name, arguments: args } }) => ({
                    id,
                    type: 'function',
                    function: { name, arguments: args },
                })),
            })
        } else if (m.role === 'tool' && typeof m.tool_call_id === 'string') {
            rounds.push({ role: 'tool', tool_call_id: m.tool_call_id, content: m.content })
        } else {
            return null
        }
    }

    return rounds
}

// --- Streaming ---

const isJson = (text) => {
    try {
        JSON.parse(text)
        return true
    } catch {
        return false
    }
}

// A call arrives in pieces: its name first, then its arguments bit by bit.
const collectCalls = () => {
    const calls = new Map()

    return {
        add(pieces) {
            for (const { index = 0, id, function: fn } of pieces || []) {
                const call = calls.get(index) ?? { id: '', name: '', args: '' }
                calls.set(index, {
                    id: call.id || id || '',
                    name: call.name + (fn?.name ?? ''),
                    args: call.args + (fn?.arguments ?? ''),
                })
            }
        },
        finished: () =>
            [...calls.values()]
                .filter((call) => call.name)
                .map(({ id, name, args }) => ({
                    name,
                    // Broken arguments reach the client, which tells the model. They
                    // must not be in the next request, which might be refused for them.
                    args,
                    message: {
                        id: id || newCallId(),
                        type: 'function',
                        function: { name, arguments: isJson(args) ? args : '{}' },
                    },
                })),
    }
}

const toMs = (ms) => (Number.isFinite(ms) && ms > 0 ? Math.round(ms * 100) / 100 : null)

// In the shape the client reads for OpenAI, plus the timings that llama.cpp adds
// and Strata copied. Any of them can be missing.
const usageReport = (usage, timings) => {
    const cached = usage?.prompt_tokens_details?.cached_tokens
    const reasoning = usage?.completion_tokens_details?.reasoning_tokens

    return {
        usage: {
            input_tokens: usage?.prompt_tokens,
            output_tokens: usage?.completion_tokens,
            ...(Number.isInteger(cached)
                ? { input_tokens_details: { cached_tokens: cached } }
                : {}),
            ...(Number.isInteger(reasoning)
                ? { output_tokens_details: { reasoning_tokens: reasoning } }
                : {}),
        },
        timing: {
            loadMs: null,
            promptMs: toMs(timings?.prompt_ms),
            promptTokens: Number.isInteger(timings?.prompt_n) ? timings.prompt_n : null,
            outputMs: toMs(timings?.predicted_ms),
        },
    }
}

// The counts come with the last piece of the answer or in a piece of their own
// after it, so the answer is complete only when the stream ends.
const partsReader = (profile) =>
    async function* (body) {
        const calls = collectCalls()
        let reason = null
        let usage
        let timings

        for await (const line of readLines(body)) {
            const data = line.startsWith('data:') ? line.slice(5).trim() : ''

            // Between the data are blank lines and, during a long wait, comments.
            if (!data) {
                yield {}
                continue
            }
            if (data === '[DONE]') break

            const event = JSON.parse(data)

            if (event.error) {
                yield {
                    error:
                        explainReason(profile, String(event.error.message ?? event.error)) ??
                        `${profile.label} reported a generation error. Check the server logs.`,
                }
                return
            }

            const choice = event.choices?.[0]
            usage = event.usage ?? usage
            timings = event.timings ?? timings
            reason = choice?.finish_reason ?? reason
            calls.add(choice?.delta?.tool_calls)

            yield {
                // Servers disagree on the name.
                thinking: choice?.delta?.reasoning_content ?? choice?.delta?.reasoning,
                text: choice?.delta?.content,
            }
        }

        if (reason) {
            yield { toolCalls: calls.finished(), done: { reason, ...usageReport(usage, timings) } }
        }
    }

const toCompatibleMessage = ({ images, ...message }) =>
    images
        ? {
              ...message,
              content: [
                  { type: 'text', text: message.content },
                  ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
              ],
          }
        : message

export const streamCompatible = (
    res,
    { provider, model, messages, maxTokens, think, tools, sampling },
) => {
    const profile = findProfile(provider)
    const send = (list, signal) =>
        ask(
            profile,
            {
                model,
                messages: list,
                think,
                tools,
                maxTokens,
                ...sampling,
                stream: true,
                stream_options: { include_usage: true },
            },
            signal,
        )

    return streamAnswer(res, {
        label: profile.label,
        logName: profile.label,
        model,
        outputLimit: maxTokens,
        think,
        useTools: !!tools,
        open: async (signal) => {
            try {
                return await send(messages.map(toCompatibleMessage), signal)
            } catch (err) {
                // Images from earlier in the chat must not stop a question that is
                // about something else.
                if (!err.imagesUnsupported || asksAboutImages(messages)) throw err
                return send(messages.map(withoutImages), signal)
            }
        },
        readParts: partsReader(profile),
    })
}
