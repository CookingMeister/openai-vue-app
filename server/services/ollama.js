// Read after dotenv.config(). The browser can select a profile, never a URL.
export function profiles() {
    return [
        { id: 'local', label: 'Ollama · Local', url: process.env.OLLAMA_LOCAL_URL || 'http://127.0.0.1:11434' },
        { id: 'remote', label: 'Ollama · Remote', url: process.env.OLLAMA_REMOTE_URL },
    ].filter(p => p.url)
}

// Keep large allocations opt-in on the host, not just in the browser.
export function limits() {
    const cap = Number(process.env.OLLAMA_MAX_CONTEXT)
    return {
        minContext: 2048,
        maxPlanningContext: 1048576,
        maxContext: Number.isSafeInteger(cap) && cap >= 4096 && cap <= 1048576 ? cap : 32768,
        maxOutput: 65536,
    }
}

export function generationOptions(budget) {
    if (budget === undefined) return {}
    const { contextWindow, defaultMax, setContext } = budget ?? {}
    const { minContext, maxContext, maxPlanningContext, maxOutput } = limits()
    const ceiling = setContext ? maxContext : maxPlanningContext
    if (!Number.isInteger(contextWindow) || contextWindow < minContext || contextWindow > ceiling ||
        !Number.isInteger(defaultMax) || defaultMax < 1 || defaultMax > maxOutput ||
        defaultMax >= contextWindow || typeof setContext !== 'boolean') return null
    return setContext ? { num_ctx: contextWindow, num_predict: defaultMax } : { num_predict: defaultMax }
}

export function validSelection(provider, model) {
    return profiles().some(p => p.id === provider) && typeof model === 'string' &&
        model.length > 0 && model.length <= 256 && !/\s/.test(model)
}

class OllamaError extends Error {}

async function request(provider, path, body, signal) {
    const profile = profiles().find(p => p.id === provider)
    if (!profile) throw new Error('Unknown Ollama profile')
    const base = profile.url.replace(/\/+$/, '').replace(/\/v1$/, '')
    const response = await fetch(`${base}/api/${path}`, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
    if (!response.ok) {
        await response.body?.cancel()
        throw new OllamaError(`Ollama returned HTTP ${response.status}. Check the model tag and Ollama logs.`)
    }
    return response
}

const contextSize = n => Number.isSafeInteger(n) && n > 0 ? n : null

// Query one model only on explicit inspection. The architecture's training
// limit is not the context actually allocated by a running Ollama instance.
export async function inspectModel(req, res) {
    const { provider } = req.params
    const model = req.body?.model
    if (!validSelection(provider, model)) return res.status(400).json({ error: 'Invalid model or profile' })
    try {
        const response = await request(provider, 'show', { model }, AbortSignal.timeout(8000))
        const { parameters, capabilities, model_info: info } = await response.json()
        const architecture = info?.['general.architecture']
        const configured = /^\s*num_ctx\s+(\d+)\s*$/m.exec(String(parameters || ''))
        res.json({
            configuredContext: contextSize(Number(configured?.[1])),
            maxContext: contextSize(info?.[`${architecture}.context_length`]),
            thinking: Array.isArray(capabilities) ? capabilities.includes('thinking') : null,
        })
    } catch {
        res.status(502).json({ error: 'Cannot inspect this model. Check the tag and server version.' })
    }
}

export async function discover(req, res) {
    const { provider } = req.params
    if (!profiles().some(p => p.id === provider)) return res.status(400).json({ error: 'Unknown profile' })
    try {
        const response = await request(provider, 'tags', undefined, AbortSignal.timeout(8000))
        const { models } = await response.json()
        const names = models.map(m => m.name).filter(name => validSelection(provider, name))
        // Older servers may not expose /ps or context_length. Keep discovery usable.
        let running = null
        try {
            const ps = await request(provider, 'ps', undefined, AbortSignal.timeout(3000))
            const data = await ps.json()
            running = data.models.map(m => ({
                name: m.name || m.model, contextWindow: contextSize(m.context_length),
            })).filter(m => names.includes(m.name))
        } catch { /* Unknown load state, not the same as no loaded models. */ }
        res.setHeader('Cache-Control', 'no-store')
        res.json({ models: names, running })
    } catch {
        res.status(502).json({ error: 'Cannot list models. Check the Ollama server and URL.' })
    }
}

export async function ollamaTitle(provider, model, messages, options) {
    const response = await request(provider, 'chat', {
        model, messages, stream: false, think: false, options: { ...options, num_predict: 64 },
    }, AbortSignal.timeout(60000))
    return (await response.json()).message?.content
}

async function* readParts(body) {
    let buffer = ''
    for await (const text of body.pipeThrough(new TextDecoderStream())) {
        const lines = (buffer + text).split('\n')
        buffer = lines.pop()
        for (const line of lines) if (line.trim()) yield JSON.parse(line)
    }
    if (buffer.trim()) yield JSON.parse(buffer)
}

// Translate Ollama NDJSON into the same events the existing Vue stream consumes.
export async function streamOllama(res, provider, model, messages, options, disableThinking = false) {
    const abort = new AbortController()
    const cancel = () => abort.abort()
    res.once('close', cancel)
    const emit = event => res.write(`data: ${JSON.stringify(event)}\n\n`)
    const started = Date.now()
    const total = AbortSignal.timeout(900000)
    let stalled = false
    const idle = setTimeout(() => { stalled = true; cancel() }, 120000)
    let stage = ''
    const progress = next => {
        if (stage === next) return
        stage = next
        console.info(`[Ollama:${provider}] ${stage} (${Date.now() - started}ms)`)
        emit({ type: 'provider.status', stage })
    }
    try {
        res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' })
        progress('waiting')
        const response = await request(provider, 'chat', {
            model, messages, stream: true, options,
            ...(disableThinking ? { think: false } : {}),
        }, AbortSignal.any([abort.signal, total]))
        progress('connected')
        let hasText = false
        let sawThinking = false
        for await (const part of readParts(response.body)) {
            idle.refresh()
            if (part.error) throw new OllamaError('Ollama reported a generation error. Check the server logs.')
            if (part.message?.thinking) {
                sawThinking = true
                if (!hasText) progress('thinking')
            }
            const delta = part.message?.content
            if (delta) {
                if (!hasText && delta.trim()) {
                    progress('streaming')
                    hasText = true
                }
                emit({ type: 'response.output_text.delta', delta })
            }
            if (part.done) {
                if (!hasText) {
                    const reason = ['length', 'stop', 'load', 'unload'].includes(part.done_reason) ? part.done_reason : 'unknown'
                    const count = Number.isInteger(part.eval_count) ? part.eval_count : 'unknown'
                    const limit = options?.num_predict ?? 'server default'
                    const summary = sawThinking ? 'Ollama returned thinking but no answer.' : 'Ollama returned no answer text.'
                    const hint = reason === 'length' ? ' Generation hit a length limit. Check Max output in Connections.' : ''
                    const error = `${summary} Stop reason: ${reason}. Generated tokens: ${count}. Requested output limit: ${limit}.${hint}`
                    console.warn(`[Ollama:${provider}] ${error}`)
                    emit({ type: 'provider.error', error, retryWithoutThinking: !disableThinking })
                    return res.end()
                }
                emit({ type: 'response.completed', response: {
                    model, truncated: part.done_reason === 'length', outputLimit: options?.num_predict,
                    usage: { input_tokens: part.prompt_eval_count, output_tokens: part.eval_count },
                } })
                return res.end()
            }
        }
        throw new OllamaError('Ollama closed the stream before generation completed.')
    } catch (err) {
        if (res.destroyed) return
        let error = 'Could not read the Ollama response. Check the server connection and logs.'
        if (err instanceof OllamaError) error = err.message
        if (total.aborted) error = 'Ollama exceeded the 15-minute generation limit.'
        if (stalled) error = `No Ollama data for 120 seconds (stage: ${stage}). Check the server queue and logs.`
        console.warn(`[Ollama:${provider}] ${stage}: ${error}`)
        if (!res.headersSent) return res.status(502).json({ error })
        emit({ type: 'provider.error', error })
        res.end()
    } finally {
        clearTimeout(idle)
        res.off('close', cancel)
        cancel()
    }
}
