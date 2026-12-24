// What turns documents and questions into vectors. The user chooses the provider in RAG
// Settings, apart from the chat model: vectors from different models cannot be compared,
// so a file would have to be indexed again with every change.
//
// The client keeps the same models in utils/embedders.js.
//
// `weakScore` is the similarity below which the best passage is hardly an answer. Each
// model has a scale of its own. Measured on this project's own files, with chunks of about
// 500 tokens, embeddinggemma-2 gave the best passage for a specific question 0.68 to 0.80,
// and for an unrelated one mostly under 0.60. Another model needs both measured again.
const OLLAMA = { model: 'embeddinggemma-2:270m', weakScore: 0.65 }

const EMBEDDERS = {
    local: OLLAMA,
    remote: OLLAMA,
    openai: { model: 'text-embedding-3-small', weakScore: 0.4 },
}

export const DEFAULT_EMBEDDER = 'local'

export const getEmbedder = (provider) =>
    Object.hasOwn(EMBEDDERS, provider) ? EMBEDDERS[provider] : null
