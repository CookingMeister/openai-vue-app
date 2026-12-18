import { closedSignal } from '../utils/closedSignal.js'
import { embed } from './ollama.js'

// Embeddings are made on this machine, whichever provider answers the chat, so
// the documents and the questions asked about them are not sent anywhere for it.
//
// The client keeps the same name in useRag.js, because vectors from different
// models cannot be compared. The prompts below belong to this model too.
export const EMBEDDING_MODEL = 'embeddinggemma-2:270m'

// The model was trained with these prompts and ranks worse without them.
const PROMPTS = {
    query: (text) => `task: search result | query: ${text}`,
    document: (text, title) => `title: ${title || 'none'} | text: ${text}`,
}

const MAX_BATCH = 64

const describeFailure = (err) => {
    if (err.status === 404) {
        return `Document search needs the embedding model. Run: ollama pull ${EMBEDDING_MODEL}`
    }
    if (err.tooLong) {
        return 'A passage is too long for the embedding model. Add the file again, with a smaller Chunk Size in RAG Settings if that is not enough.'
    }
    if (err.status) return `Ollama could not embed the text (HTTP ${err.status}). Check its logs.`
    if (err.name === 'TimeoutError') return 'Ollama took too long to embed the text.'

    return 'Cannot reach Ollama on this machine, which document search needs.'
}

const createEmbeddings = async (req, res) => {
    const { input, kind, title = '' } = req.body || {}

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

    const name = title.replace(/\s+/g, ' ').trim()
    const signal = closedSignal(res)

    try {
        const embeddings = await embed(
            EMBEDDING_MODEL,
            input.map((text) => PROMPTS[kind](text, name)),
            // The start of a very long question is enough to search with, but a
            // document with parts missing must not pass for a complete one.
            { truncate: kind === 'query', signal },
        )

        // The client pairs these with its chunks by position.
        if (!Array.isArray(embeddings) || embeddings.length !== input.length) {
            res.status(502).json({ error: 'Unexpected embeddings response from Ollama' })
            return
        }

        res.json({ model: EMBEDDING_MODEL, embeddings })
    } catch (err) {
        if (signal.aborted) return

        console.warn('[Embeddings]', err.message)
        res.status(502).json({ error: describeFailure(err) })
    }
}

export default { createEmbeddings }
