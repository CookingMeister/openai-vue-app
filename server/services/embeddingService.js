import axios from 'axios'

import { DEFAULT_EMBEDDER, getEmbedder } from '../config/embeddings.js'
import { closedSignal } from '../utils/closedSignal.js'
import { estimateTokens } from '../utils/tokens.js'
import { embed, profiles } from './ollama.js'

// Turns text into vectors, with the provider the user chose in RAG Settings.

const MAX_BATCH = 64

const ELSEWHERE = 'Or choose another embedding provider in RAG Settings.'
const TOO_LONG =
    'A passage is too long for the embedding model. Add the file again, with a smaller Chunk Size in RAG Settings if that is not enough.'

// An error whose message is meant for the user.
class EmbeddingError extends Error {}

// --- Ollama ---

// embeddinggemma was trained with these prompts and ranks worse without them.
const PROMPTS = {
    query: (text) => `task: search result | query: ${text}`,
    document: (text, title) => `title: ${title || 'none'} | text: ${text}`,
}

const describeOllamaFailure = (err, provider, model) => {
    if (err.status === 404) {
        return `Document search needs the embedding model. Run: ollama pull ${model}`
    }
    if (err.tooLong) return TOO_LONG
    if (err.status) return `Ollama could not embed the text (HTTP ${err.status}). Check its logs.`
    if (err.name === 'TimeoutError') return 'Ollama took too long to embed the text.'

    const place = provider === 'remote' ? 'your remote Ollama' : 'Ollama on this machine'
    return `Cannot reach ${place}, which document search needs. Start it. ${ELSEWHERE}`
}

const embedWithOllama = async ({ provider, model, input, kind, title, signal }) => {
    try {
        return await embed(
            provider,
            model,
            input.map((text) => PROMPTS[kind](text, title)),
            // The start of a very long question is enough to search with, but a
            // document with parts missing must not pass for a complete one.
            { truncate: kind === 'query', signal },
        )
    } catch (err) {
        console.warn('[Embeddings]', err.message)
        throw new EmbeddingError(describeOllamaFailure(err, provider, model))
    }
}

// --- OpenAI ---

const OPENAI_URL = 'https://api.openai.com/v1/embeddings'
const OPENAI_TIMEOUT_MS = 60000

// OpenAI reads up to 8,192 tokens and refuses more. The rest is for what the estimate
// is off by.
const MAX_QUESTION_TOKENS = 6000

const shorten = (text) => {
    let short = text
    while (estimateTokens(short) > MAX_QUESTION_TOKENS) {
        short = short.slice(0, Math.floor(short.length * 0.8))
    }
    return short
}

const embedWithOpenAI = async ({ model, input, kind, signal }) => {
    if (!process.env.OPENAI_API_KEY) {
        throw new EmbeddingError(`OPENAI_API_KEY is not configured. ${ELSEWHERE}`)
    }

    let response
    try {
        response = await axios.post(
            OPENAI_URL,
            {
                model,
                input: kind === 'query' ? input.map(shorten) : input,
                encoding_format: 'float',
            },
            {
                headers: {
                    Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
                    'Content-Type': 'application/json',
                },
                signal,
                timeout: OPENAI_TIMEOUT_MS,
                validateStatus: () => true,
                maxBodyLength: Infinity,
                maxContentLength: Infinity,
            },
        )
    } catch (err) {
        console.warn('[Embeddings]', err.message)
        throw new EmbeddingError(`Cannot reach OpenAI to embed the text. ${ELSEWHERE}`)
    }

    if (response.status >= 400) {
        const reason = response.data?.error?.message
        console.warn('[Embeddings]', reason ?? response.status)
        if (/maximum (context|input) length/i.test(reason)) throw new EmbeddingError(TOO_LONG)
        throw new EmbeddingError(reason || `OpenAI could not embed the text (HTTP ${response.status}).`)
    }

    const items = response.data?.data
    // Each says which text it belongs to, so their order need not be relied on.
    return Array.isArray(items)
        ? [...items].sort((a, b) => a.index - b.index).map((item) => item.embedding)
        : null
}

// --- Requests ---

const isSetUp = (provider) =>
    !!getEmbedder(provider) && (provider === 'openai' || profiles().some((p) => p.id === provider))

const createEmbeddings = async (req, res) => {
    const { provider = DEFAULT_EMBEDDER, input, kind, title = '' } = req.body || {}

    if (!Array.isArray(input) || !input.length || input.length > MAX_BATCH) {
        res.status(400).json({ error: `input must be an array of 1 to ${MAX_BATCH} strings` })
        return
    }

    if (input.some((t) => typeof t !== 'string' || !t.trim())) {
        res.status(400).json({ error: 'every input item must be a non-empty string' })
        return
    }

    if (!Object.hasOwn(PROMPTS, kind) || typeof title !== 'string') {
        res.status(400).json({ error: 'kind must be "query" or "document"' })
        return
    }

    // Never another one in its place: the user decides where the text goes.
    if (!isSetUp(provider)) {
        res.status(400).json({
            error: 'This embedding provider is not set up. Choose another one in RAG Settings.',
        })
        return
    }

    const { model } = getEmbedder(provider)
    const signal = closedSignal(res)
    const run = provider === 'openai' ? embedWithOpenAI : embedWithOllama

    try {
        const name = title.replace(/\s+/g, ' ').trim()
        const embeddings = await run({ provider, model, input, kind, title: name, signal })

        // The client pairs these with its chunks by position.
        if (!Array.isArray(embeddings) || embeddings.length !== input.length) {
            throw new EmbeddingError('Unexpected response from the embedding provider.')
        }

        res.json({ model, embeddings })
    } catch (err) {
        if (signal.aborted) return
        if (!(err instanceof EmbeddingError)) throw err
        res.status(502).json({ error: err.message })
    }
}

export default { createEmbeddings }
