// Read after dotenv.config(). The browser can select a profile, never a URL.
export function profiles() {
    return [
        { id: 'local', label: 'Ollama · Local', url: process.env.OLLAMA_LOCAL_URL || 'http://127.0.0.1:11434' },
        { id: 'remote', label: 'Ollama · Remote', url: process.env.OLLAMA_REMOTE_URL },
    ].filter(p => p.url)
}

export function validSelection(provider, model) {
    return profiles().some(p => p.id === provider) && typeof model === 'string' &&
        model.length > 0 && model.length <= 256 && !/\s/.test(model)
}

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
        throw new Error(`Ollama returned HTTP ${response.status}`)
    }
    return response
}

export async function discover(req, res) {
    const { provider } = req.params
    if (!profiles().some(p => p.id === provider)) return res.status(400).json({ error: 'Unknown profile' })
    try {
        const response = await request(provider, 'tags', undefined, AbortSignal.timeout(8000))
        const { models } = await response.json()
        res.setHeader('Cache-Control', 'no-store')
        res.json({ models: models.map(m => m.name).filter(name => validSelection(provider, name)) })
    } catch {
        res.status(502).json({ error: 'Cannot list models. Check the Ollama server and URL.' })
    }
}

export async function ollamaTitle(provider, model, messages) {
    const response = await request(provider, 'chat', {
        model, messages, stream: false, think: false, options: { num_predict: 64 },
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
export async function streamOllama(res, provider, model, messages) {
    const abort = new AbortController()
    const cancel = () => abort.abort()
    res.once('close', cancel)
    const emit = event => res.write(`data: ${JSON.stringify(event)}\n\n`)
    try {
        const response = await request(provider, 'chat', {
            model, messages, stream: true,
        }, AbortSignal.any([abort.signal, AbortSignal.timeout(900000)]))
        res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' })
        for await (const part of readParts(response.body)) {
            if (part.error) throw new Error('Ollama generation failed')
            const delta = part.message?.content
            if (delta) emit({ type: 'response.output_text.delta', delta })
            if (part.done) {
                emit({ type: 'response.completed', response: {
                    model, usage: { input_tokens: part.prompt_eval_count, output_tokens: part.eval_count },
                } })
                return res.end()
            }
        }
        throw new Error('Incomplete Ollama response')
    } catch {
        if (res.destroyed) return
        const error = 'Ollama generation failed. Check the connection and selected model.'
        if (!res.headersSent) return res.status(502).json({ error })
        emit({ type: 'provider.error', error })
        res.end()
    } finally {
        res.off('close', cancel)
        cancel()
    }
}
