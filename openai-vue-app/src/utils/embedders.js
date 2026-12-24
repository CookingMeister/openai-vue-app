// Who can turn documents and questions into vectors. The models must match the server's
// config/embeddings.js. Vectors from different models are useless next to each other, so
// each chunk records what made it.
//
// `minSim` is the similarity a passage needs by default, as each model has a scale of its
// own. `batch` is how many passages go into one request: few where the model runs on a CPU,
// so that progress moves every few seconds and a question asked meanwhile does not wait
// long for its turn.
const OLLAMA = { model: 'embeddinggemma-2:270m', minSim: 0.6, batch: 8 }

const EMBEDDERS = {
    local: { ...OLLAMA, privacy: 'Files and questions are embedded on this computer.' },
    remote: { ...OLLAMA, privacy: 'The text of the files and your questions go to your remote Ollama.' },
    openai: {
        model: 'text-embedding-3-small',
        minSim: 0.33,
        batch: 32,
        privacy:
            'The whole text of the files and your questions go to OpenAI, which bills you for it, even when a local model answers.',
    },
}

export const DEFAULT_EMBEDDER = 'local'

export const canEmbed = (provider) => Object.hasOwn(EMBEDDERS, provider)

export const getEmbedder = (provider) => EMBEDDERS[canEmbed(provider) ? provider : DEFAULT_EMBEDDER]
