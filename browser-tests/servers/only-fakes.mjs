// Loaded into the backend before its own code. Requests for Exa go to the fake
// one, and anything else that is not a fake is refused, so that a test can never
// reach a real service or a real Ollama.
const { FAKE_URL } = process.env
const realFetch = globalThis.fetch

globalThis.fetch = (input, init) => {
    const url = String(input).replace('https://mcp.exa.ai/mcp', `${FAKE_URL}/exa`)

    if (!url.startsWith(`${FAKE_URL}/`)) {
        throw new Error(`Tests may not contact ${new URL(url).origin}`)
    }

    return realFetch(url, init)
}
