import { randomUUID } from 'node:crypto'

import { closedSignal } from '../utils/closedSignal.js'

// Ollama client: discovery, inspection, streaming chat and titles, spoken over
// Ollama's native API. Profiles are read from the environment on each call
// because dotenv.config() runs after this module is loaded.

const DEFAULT_LOCAL_URL = 'http://127.0.0.1:11434'
const DEFAULT_MAX_CONTEXT = 32768

const DISCOVERY_TIMEOUT_MS = 8000
const RUNNING_TIMEOUT_MS = 3000
const TITLE_TIMEOUT_MS = 60000
const TITLE_MAX_TOKENS = 64
const EMBED_TIMEOUT_MS = 180000
const EMBED_CONTEXT = 8192

// Ollama sends nothing at all, headers included, until the first token exists.
// Loading a model, waiting behind another request and reading a long prompt all
// happen inside that silence, so it is allowed far more time than a gap between
// tokens. Kept just under the 300 s at which Node's fetch gives up by itself,
// so the user sees this explanation rather than a bare network error.
const FIRST_DATA_TIMEOUT_MS = 285000
const IDLE_TIMEOUT_MS = 120000
const TOTAL_TIMEOUT_MS = 900000

const DONE_REASONS = ['length', 'stop', 'load', 'unload']

// The browser can select a profile, never a URL.
export const profiles = () =>
    [
        {
            id: 'local',
            label: 'Ollama · Local',
            url: process.env.OLLAMA_LOCAL_URL || DEFAULT_LOCAL_URL,
        },
        { id: 'remote', label: 'Ollama · Remote', url: process.env.OLLAMA_REMOTE_URL },
    ].filter((p) => p.url)

// Keep large allocations opt-in on the host, not just in the browser.
export const limits = () => {
    const cap = Number(process.env.OLLAMA_MAX_CONTEXT)
    const validCap = Number.isSafeInteger(cap) && cap >= 4096 && cap <= 1048576

    return {
        minContext: 2048,
        maxPlanningContext: 1048576,
        maxContext: validCap ? cap : DEFAULT_MAX_CONTEXT,
        maxOutput: 65536,
    }
}

// Maps a client budget onto Ollama options. No budget means "leave the server's
// settings alone"; an invalid one returns null so the caller can reject it.
export const generationOptions = (budget) => {
    if (budget === undefined) return {}

    const { contextWindow, defaultMax, setContext } = budget ?? {}
    const { minContext, maxContext, maxPlanningContext, maxOutput } = limits()
    const ceiling = setContext ? maxContext : maxPlanningContext

    const validContext =
        Number.isInteger(contextWindow) && contextWindow >= minContext && contextWindow <= ceiling
    const validOutput =
        Number.isInteger(defaultMax) &&
        defaultMax >= 1 &&
        defaultMax <= maxOutput &&
        defaultMax < contextWindow

    if (!validContext || !validOutput || typeof setContext !== 'boolean') return null

    return setContext
        ? { num_ctx: contextWindow, num_predict: defaultMax }
        : { num_predict: defaultMax }
}

const isProfile = (provider) => profiles().some((p) => p.id === provider)

const isModelTag = (model) =>
    typeof model === 'string' && model.length > 0 && model.length <= 256 && !/\s/.test(model)

export const validSelection = (provider, model) => isProfile(provider) && isModelTag(model)

// On, off, or a level named by the model itself. Absent means the model's own
// default, which is not the same as either.
const isThinkingValue = (value) =>
    typeof value === 'boolean' || (typeof value === 'string' && /^[\w-]{1,32}$/.test(value))

export const validThinking = (value) => value === undefined || isThinkingValue(value)

// Marks messages written here, which are safe to show to the user as they are.
class OllamaError extends Error {}

// The one failure the user can do something about without reading Ollama's logs.
const explainMemory = (reason) =>
    /out of memory|requires more system memory/i.test(reason)
        ? 'Ollama ran out of memory. Try again, or use a smaller model or a shorter question.'
        : null

const request = async (provider, path, body, signal) => {
    const profile = profiles().find((p) => p.id === provider)
    if (!profile) throw new Error('Unknown Ollama profile')

    const base = profile.url.replace(/\/+$/, '').replace(/\/v1$/, '')

    const response = await fetch(`${base}/api/${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })

    if (!response.ok) {
        const reason = await response.text().catch(() => '')
        const error = new OllamaError(
            explainMemory(reason) ??
                `Ollama returned HTTP ${response.status}. Check the model tag and Ollama logs.`,
        )
        error.status = response.status
        error.tooLong = response.status === 400 && /context length/i.test(reason)
        error.toolsUnsupported =
            response.status === 400 && /does not support.*\btools\b/i.test(reason)
        throw error
    }

    return response
}

const contextSize = (n) => (Number.isSafeInteger(n) && n > 0 ? n : null)

// --- Discovery ---

// Loaded models and the context each one was actually given. Older servers may
// not expose /ps or context_length, so null means "unknown", which is not the
// same as an empty list.
const listRunning = async (provider) => {
    try {
        const response = await request(
            provider,
            'ps',
            undefined,
            AbortSignal.timeout(RUNNING_TIMEOUT_MS),
        )
        const { models } = await response.json()

        return models
            .map((m) => ({ name: m.name || m.model, contextWindow: contextSize(m.context_length) }))
            .filter((m) => isModelTag(m.name))
    } catch {
        return null
    }
}

export const discover = async (req, res) => {
    const { provider } = req.params

    if (!isProfile(provider)) {
        res.status(400).json({ error: 'Unknown profile' })
        return
    }

    try {
        const response = await request(
            provider,
            'tags',
            undefined,
            AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
        )
        const { models } = await response.json()
        const names = models.map((m) => m.name).filter(isModelTag)
        const running = await listRunning(provider)

        res.setHeader('Cache-Control', 'no-store')
        res.json({ models: names, running })
    } catch {
        res.status(502).json({ error: 'Cannot list models. Check the Ollama server and URL.' })
    }
}

// Load state alone. Cheap for the server, and loads nothing.
export const readRunning = async (req, res) => {
    const { provider } = req.params

    if (!isProfile(provider)) {
        res.status(400).json({ error: 'Unknown profile' })
        return
    }

    res.setHeader('Cache-Control', 'no-store')
    res.json({ running: await listRunning(provider) })
}

// Loads a model ahead of a question, to find out how much context the server
// gives it. The question would load it anyway, so this takes no extra time.
export const loadModel = async (req, res) => {
    const { provider } = req.params
    const model = req.body?.model

    if (!validSelection(provider, model)) {
        res.status(400).json({ error: 'Invalid model or profile' })
        return
    }

    const signal = AbortSignal.any([
        closedSignal(res),
        AbortSignal.timeout(FIRST_DATA_TIMEOUT_MS),
    ])

    try {
        // No prompt: load only.
        const response = await request(provider, 'generate', { model, stream: false }, signal)
        await response.json()
        res.json({ running: await listRunning(provider) })
    } catch {
        res.status(502).json({ error: 'Cannot load this model. Check the Ollama server.' })
    }
}

// Newer servers list what `think` accepts for each model, and [false] there
// means it cannot think at all. Older ones only say whether it can, so the
// values stay null and the client offers plain on and off.
const describeThinking = ({ thinking, capabilities }) => {
    const listed = Array.isArray(thinking?.values) ? thinking.values.filter(isThinkingValue) : []

    if (listed.length) {
        return {
            thinking: listed.some((value) => value !== false),
            thinkingValues: listed,
            thinkingDefault: isThinkingValue(thinking.default) ? thinking.default : null,
        }
    }

    return {
        thinking: Array.isArray(capabilities) ? capabilities.includes('thinking') : null,
        thinkingValues: null,
        thinkingDefault: null,
    }
}

// Queries one model, only on explicit inspection. The architecture's training
// limit is not the context actually allocated by a running Ollama instance, so
// the two are reported separately.
export const inspectModel = async (req, res) => {
    const { provider } = req.params
    const model = req.body?.model

    if (!validSelection(provider, model)) {
        res.status(400).json({ error: 'Invalid model or profile' })
        return
    }

    try {
        const response = await request(
            provider,
            'show',
            { model },
            AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
        )
        const data = await response.json()
        const { parameters, model_info: info } = data
        const architecture = info?.['general.architecture']
        const configured = /^\s*num_ctx\s+(\d+)\s*$/m.exec(String(parameters || ''))

        res.json({
            configuredContext: contextSize(Number(configured?.[1])),
            maxContext: contextSize(info?.[`${architecture}.context_length`]),
            ...describeThinking(data),
        })
    } catch {
        res.status(502).json({
            error: 'Cannot inspect this model. Check the tag and server version.',
        })
    }
}

// --- Generation ---

export const ollamaTitle = async (provider, model, messages, options) => {
    const response = await request(
        provider,
        'chat',
        {
            model,
            messages,
            stream: false,
            think: false,
            options: { ...options, num_predict: TITLE_MAX_TOKENS },
        },
        AbortSignal.timeout(TITLE_TIMEOUT_MS),
    )

    return (await response.json()).message?.content
}

// --- Tools ---

// Restates one of our tools for Ollama, which has no strict mode: an argument
// that may be null there is simply optional here. Local models follow a plain
// type more reliably than a list of types, and some templates cannot print one.
export const toOllamaTool = ({ name, description, parameters }) => {
    const properties = {}
    const required = []

    for (const [key, schema] of Object.entries(parameters.properties)) {
        const types = [schema.type].flat()

        properties[key] = { ...schema, type: types.find((type) => type !== 'null') }
        if (!types.includes('null')) required.push(key)
    }

    return {
        type: 'function',
        function: { name, description, parameters: { type: 'object', properties, required } },
    }
}

const isToolCall = (call) =>
    typeof call?.function?.name === 'string' && typeof call.function.arguments === 'object'

// Ollama keeps nothing between requests, so the client sends back every tool
// round of the turn: the model's own message, then one result per call.
// Returns null when they are not in that shape.
export const readToolMessages = (messages = []) => {
    if (!Array.isArray(messages)) return null

    const rounds = []

    for (const m of messages) {
        if (typeof m?.content !== 'string') return null

        if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.every(isToolCall)) {
            rounds.push({
                role: 'assistant',
                content: m.content,
                // Reasoning models expect to see why they made the call.
                ...(typeof m.thinking === 'string' ? { thinking: m.thinking } : {}),
                tool_calls: m.tool_calls,
            })
        } else if (m.role === 'tool' && typeof m.tool_name === 'string') {
            rounds.push({
                role: 'tool',
                tool_name: m.tool_name,
                tool_call_id: String(m.tool_call_id),
                content: m.content,
            })
        } else {
            return null
        }
    }

    return rounds
}

// --- Embeddings ---

// Always on this machine, and on its CPU: the model is small enough for that,
// and on the GPU it would compete with the chat model for memory. Without
// `truncate`, text over the model's context is an error rather than cut short.
export const embed = async (model, input, { truncate, signal }) => {
    const response = await request(
        'local',
        'embed',
        { model, input, truncate, options: { num_gpu: 0, num_ctx: EMBED_CONTEXT } },
        AbortSignal.any([signal, AbortSignal.timeout(EMBED_TIMEOUT_MS)]),
    )

    return (await response.json()).embeddings
}

// --- Streaming ---

// Yields one parsed object per NDJSON line, whatever the network chunking.
async function* readParts(body) {
    let buffer = ''

    for await (const text of body.pipeThrough(new TextDecoderStream())) {
        const lines = (buffer + text).split('\n')
        buffer = lines.pop()

        for (const line of lines) {
            if (line.trim()) yield JSON.parse(line)
        }
    }

    if (buffer.trim()) yield JSON.parse(buffer)
}

// The calls in the shape the client reads for OpenAI, and the message they came
// in, which the client sends back along with the results.
const toolRound = ({ text, thinking, toolCalls }) => ({
    output: toolCalls.map(({ id, function: { name, arguments: args } }) => ({
        type: 'function_call',
        call_id: id,
        name,
        arguments: JSON.stringify(args),
    })),
    toolMessage: {
        role: 'assistant',
        content: text,
        ...(thinking ? { thinking } : {}),
        tool_calls: toolCalls,
    },
})

const toMs = (ns) => (Number.isFinite(ns) && ns > 0 ? Math.round(ns / 1e4) / 100 : null)

// The closing message's counters, in the shape the client reads for OpenAI plus
// Ollama's own timings, which are nanoseconds. Any of them can be missing.
//
// prompt_eval_count includes tokens reused from the cache, but the duration
// covers only the rest. So the number actually read is given only by servers
// that also report the cached part; without it a prompt speed would be wrong.
const usageReport = (part) => {
    const cached = part.prompt_eval_cached_count
    const hasCached = Number.isInteger(cached)

    return {
        usage: {
            input_tokens: part.prompt_eval_count,
            output_tokens: part.eval_count,
            ...(hasCached ? { input_tokens_details: { cached_tokens: cached } } : {}),
        },
        timing: {
            loadMs: toMs(part.load_duration),
            promptMs: toMs(part.prompt_eval_duration),
            promptTokens: hasCached ? Math.max(0, (part.prompt_eval_count || 0) - cached) : null,
            outputMs: toMs(part.eval_duration),
        },
    }
}

// Why a generation ended without any answer text, in terms the user can act on.
const describeEmptyAnswer = (part, { sawThinking, options }) => {
    const reason = DONE_REASONS.includes(part.done_reason) ? part.done_reason : 'unknown'
    const count = Number.isInteger(part.eval_count) ? part.eval_count : 'unknown'
    const limit = options?.num_predict ?? 'server default'

    const summary = sawThinking
        ? 'Ollama returned thinking but no answer.'
        : 'Ollama returned no answer text.'
    const hint =
        reason === 'length'
            ? ' Generation hit a length limit. Check Max output in Connections.'
            : ''

    return `${summary} Stop reason: ${reason}. Generated tokens: ${count}. Requested output limit: ${limit}.${hint}`
}

// Translates Ollama NDJSON into the same events the existing Vue stream consumes.
// `think` left undefined is dropped from the request, so the model decides. A
// model that cannot call tools gets `messagesWithoutTools` instead, or an error if
// that is null because the turn depends on them.
export const streamOllama = async (
    res,
    { provider, model, messages, options, think, tools, messagesWithoutTools = messages },
) => {
    const started = Date.now()
    const abort = new AbortController()
    const total = AbortSignal.timeout(TOTAL_TIMEOUT_MS)

    const cancel = () => abort.abort()
    res.once('close', cancel)

    let stalledAfter = 0
    const startStallTimer = (ms) =>
        setTimeout(() => {
            stalledAfter = ms
            cancel()
        }, ms)
    let stallTimer = startStallTimer(FIRST_DATA_TIMEOUT_MS)

    const emit = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`)

    let stage = ''
    const progress = (next) => {
        if (stage === next) return

        stage = next
        console.info(`[Ollama:${provider}] ${stage} (${Date.now() - started}ms)`)
        emit({ type: 'provider.status', stage })
    }

    try {
        res.set({
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        })
        progress('waiting')

        const signal = AbortSignal.any([abort.signal, total])
        const ask = (extra) =>
            request(provider, 'chat', { model, stream: true, think, options, ...extra }, signal)

        let response
        try {
            response = await ask({ messages, tools })
        } catch (err) {
            // Ollama checks this before it loads anything, so asking again is
            // cheap, and saves inspecting every model beforehand.
            if (!tools || !err.toolsUnsupported) throw err

            if (!messagesWithoutTools) {
                throw new OllamaError(
                    'This model cannot use tools, which web search needs. Turn off Web Search or choose another model.',
                )
            }

            console.info(`[Ollama:${provider}] ${model} cannot call tools, continuing without`)
            response = await ask({ messages: messagesWithoutTools })
        }

        clearTimeout(stallTimer)
        stallTimer = startStallTimer(IDLE_TIMEOUT_MS)
        progress('connected')

        let hasText = false
        let text = ''
        let thinking = ''
        const toolCalls = []

        for await (const part of readParts(response.body)) {
            stallTimer.refresh()

            if (part.error) {
                throw new OllamaError(
                    explainMemory(part.error) ??
                        'Ollama reported a generation error. Check the server logs.',
                )
            }

            if (part.message?.thinking) {
                thinking += part.message.thinking
                if (!hasText) progress('thinking')
            }

            const delta = part.message?.content
            if (delta) {
                if (!hasText && delta.trim()) {
                    progress('streaming')
                    hasText = true
                }
                text += delta
                emit({ type: 'response.output_text.delta', delta })
            }

            for (const call of part.message?.tool_calls || []) {
                if (tools && isToolCall(call)) {
                    toolCalls.push({ ...call, id: call.id || `call_${randomUUID()}` })
                }
            }

            if (!part.done) continue

            // A cut-off round may be missing calls, so it runs none.
            const runsTools = toolCalls.length > 0 && part.done_reason !== 'length'

            if (hasText || runsTools) {
                emit({
                    type: 'response.completed',
                    response: {
                        model,
                        truncated: part.done_reason === 'length',
                        outputLimit: options?.num_predict,
                        ...usageReport(part),
                        ...(runsTools ? toolRound({ text, thinking, toolCalls }) : {}),
                    },
                })
            } else {
                const error = describeEmptyAnswer(part, { sawThinking: !!thinking, options })
                console.warn(`[Ollama:${provider}] ${error}`)
                emit({
                    type: 'provider.error',
                    error,
                    retryWithoutThinking: think !== false,
                    response: { model, ...usageReport(part) },
                })
            }

            res.end()
            return
        }

        throw new OllamaError('Ollama closed the stream before generation completed.')
    } catch (err) {
        if (res.destroyed) return

        let error = 'Could not read the Ollama response. Check the server connection and logs.'
        if (err instanceof OllamaError) error = err.message
        if (total.aborted) error = 'Ollama exceeded the 15-minute generation limit.'
        if (stalledAfter) {
            error = `No Ollama data for ${stalledAfter / 1000} seconds (stage: ${stage}). Check the server queue and logs.`
        }

        console.warn(`[Ollama:${provider}] ${stage}: ${error}`)
        // The SSE body has already started, so the failure travels as an event.
        emit({ type: 'provider.error', error })
        res.end()
    } finally {
        clearTimeout(stallTimer)
        res.off('close', cancel)
        cancel()
    }
}
