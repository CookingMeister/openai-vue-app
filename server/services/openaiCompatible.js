import { closedSignal } from '../utils/closedSignal.js'
import { ProviderError, newCallId, readLines, streamAnswer } from './localStream.js'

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

// What the user can do something about, recognised by the server's own wording.
// Anything else it says stays out of the answer.
const explainReason = ({ label }, reason) => {
    if (/prompt is too long|context (size|length|window)/i.test(reason)) {
        return `This chat is too long for the context ${label} was started with. Start a new chat, or attach less.`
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
        throw new ProviderError(
            explainReason(profile, reason) ?? explainStatus(profile, response.status),
        )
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

// Strata describes the loaded model under `meta`. With an administrator's key it
// also lists models it could load instead, without one.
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
                loaded: !!meta,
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

// Switching models takes a while and affects everyone using the server, so only
// the loaded one is offered, unless the server does not say which that is.
const offered = (models) => {
    const loaded = models.filter((m) => m.loaded)
    return loaded.length ? loaded : models
}

const runningIn = (models) =>
    models.filter((m) => m.loaded).map(({ id, context }) => ({ name: id, contextWindow: context }))

// Runs one request of the Connections dialog or the model menu.
const answerWith = async (req, res, describe) => {
    const profile = findProfile(req.params.provider)

    if (!profile) {
        res.status(400).json({ error: 'Unknown profile' })
        return
    }

    try {
        const signal = AbortSignal.any([
            closedSignal(res),
            AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
        ])
        const answer = describe(await listModels(profile, signal), profile)

        res.setHeader('Cache-Control', 'no-store')
        res.json(answer)
    } catch (err) {
        const error =
            err instanceof ProviderError
                ? err.message
                : `Cannot list models. Check the ${profile.label} server and URL.`
        res.status(502).json({ error })
    }
}

// The list already says all there is to know about a model, so it is passed on
// rather than left for an inspection.
export const discoverCompatible = (req, res) =>
    answerWith(req, res, (models) => ({
        models: offered(models).map((m) => m.id),
        running: runningIn(models),
        details: Object.fromEntries(
            models.filter((m) => m.loaded).map(({ id, details }) => [id, details]),
        ),
    }))

// Also answers a request to load a model: the server has done that by itself.
export const readCompatibleRunning = (req, res) =>
    answerWith(req, res, (models) => ({ running: runningIn(models) }))

export const inspectCompatible = (req, res) =>
    answerWith(req, res, (models, { label }) => {
        const model = models.find((m) => m.id === req.body?.model)
        if (!model) throw new ProviderError(`${label} does not have this model.`)
        return model.details
    })

// Strata answers with whatever is loaded when it does not know a model, loads
// another one when it does, and ignores a thinking level it does not have. All of
// that without a word, so it is checked first. The check does not wait in the queue.
const checkSelection = async (profile, { model, think }, signal) => {
    const models = offered(
        await listModels(
            profile,
            AbortSignal.any([signal, AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)]),
        ),
    )
    const found = models.find((m) => m.id === model)

    if (!found) {
        throw new ProviderError(
            `${profile.label} no longer offers ${model}. Choose a model again in the model menu.`,
        )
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

const ask = async (profile, { model, think, maxTokens, ...body }, signal) => {
    await checkSelection(profile, { model, think }, signal)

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
        { model, messages, think: false, maxTokens: TITLE_MAX_TOKENS, stream: false },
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

export const streamCompatible = (res, { provider, model, messages, maxTokens, think, tools }) => {
    const profile = findProfile(provider)

    return streamAnswer(res, {
        label: profile.label,
        logName: profile.label,
        model,
        outputLimit: maxTokens,
        think,
        useTools: !!tools,
        open: (signal) =>
            ask(
                profile,
                {
                    model,
                    messages,
                    think,
                    tools,
                    maxTokens,
                    stream: true,
                    stream_options: { include_usage: true },
                },
                signal,
            ),
        readParts: partsReader(profile),
    })
}
