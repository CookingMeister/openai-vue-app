import { isPublicUrl } from '../utils/publicUrl.js'

// Web search for Ollama models, through Exa. OpenAI models use OpenAI's own.
//
// Works without an account, through the free endpoint Exa runs for AI agents.
// With EXA_API_KEY set it uses the normal API, which has higher limits.
//
// Exa also fetches the pages. This server never opens an address that a model
// or a web page came up with, so neither can make it reach into this network.
const API_URL = 'https://api.exa.ai'
const FREE_URL = 'https://mcp.exa.ai/mcp'
const TIMEOUT_MS = 25000

const MAX_RESULTS = 5
const MAX_QUERY_LENGTH = 1000
const MAX_TITLE_LENGTH = 200
const EXTRACT_CHARS = 1500
const PAGE_CHARS = 20000

const FAILURES = {
    401: 'Exa did not accept the API key. Check EXA_API_KEY in server/.env.',
    402: 'The Exa account has no credit left.',
    429: 'Exa is receiving too many searches. Try again in a moment.',
    503: 'Exa is overloaded. Try again in a moment.',
}
const FREE_FAILURES = {
    ...FAILURES,
    403: 'Exa refused the free search. An EXA_API_KEY in server/.env may help.',
    429: 'The free search limit has been reached. Try again later, or add an EXA_API_KEY to server/.env.',
}

// Read on each call because dotenv.config() runs after this module is loaded.
const apiKey = () => process.env.EXA_API_KEY?.trim()

// Exa does not publish its limits, so the time of each request and whatever it says
// about them are logged to work from. What was searched for is private and is not.
const log = (message) => console.info(`[Web] ${new Date().toISOString()} ${message}`)

const LIMIT_HEADER = /^(retry-after|(x-)?ratelimit(-.+)?)$/

const describeLimits = (headers) => {
    const hints = [...headers]
        .filter(([name]) => LIMIT_HEADER.test(name))
        .map(([name, value]) => `${name}: ${value}`)

    return hints.length ? hints.join(', ') : 'no limit headers'
}

const failed = (status, headers) => {
    const limits = status === 429 && headers ? ` (${describeLimits(headers)})` : ''

    return Object.assign(new Error(`Exa returned HTTP ${status}${limits}`), { status })
}

const describeFailure = (err) => {
    const known = apiKey() ? FAILURES : FREE_FAILURES

    if (err.status) return known[err.status] || `Exa returned an error (HTTP ${err.status}).`
    if (err.name === 'TimeoutError') return 'Exa took too long to answer.'
    if (err instanceof SyntaxError) return 'Exa sent an answer this app cannot read.'

    return 'Cannot reach Exa. Check the internet connection.'
}

const post = async (url, body, headers, signal) => {
    const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    })

    if (!response.ok) throw failed(response.status, response.headers)
    return response
}

// --- With a key ---

const askApi = async (path, body, signal) => {
    const response = await post(`${API_URL}/${path}`, body, { 'x-api-key': apiKey() }, signal)
    const data = await response.json()
    const cost = data.costDollars?.total

    log(`${path}${Number.isFinite(cost) ? ` ($${cost})` : ''}`)

    return data
}

const api = {
    search: async (query, signal) => {
        const { results } = await askApi(
            'search',
            {
                query,
                type: 'auto',
                numResults: MAX_RESULTS,
                contents: { highlights: { maxCharacters: EXTRACT_CHARS } },
            },
            signal,
        )

        return results.map((r) => ({
            title: r.title,
            url: r.url,
            published: r.publishedDate,
            text: [r.highlights ?? []].flat().join('\n…\n'),
        }))
    },

    read: async (url, signal) => {
        const { results } = await askApi(
            'contents',
            { urls: [url], text: { maxCharacters: PAGE_CHARS } },
            signal,
        )

        // Exa answers 200 even when the page itself could not be read.
        return results?.[0]
    },
}

// --- Without one ---

// Calls one tool on Exa's MCP server. It answers with a single JSON-RPC message,
// normally wrapped in an event stream, and puts everything in one text.
const askFree = async (name, args, signal) => {
    const response = await post(
        FREE_URL,
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
        { Accept: 'application/json, text/event-stream' },
        signal,
    )
    const raw = await response.text()
    const lastEvent = raw
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .at(-1)
    const { result, error } = JSON.parse(lastEvent ? lastEvent.slice(5) : raw)

    const text = (result?.content ?? [])
        .map((part) => part.text)
        .filter((part) => typeof part === 'string')
        .join('\n')
    const isError = !!error || result?.isError === true

    // The limit can also be reported inside an answer that looks successful.
    if (isError && /rate limit/i.test(error?.message || text)) throw failed(429, response.headers)

    log(`${name} (free)`)
    return { text, isError }
}

const RESULT = /^Title: (.*)\nURL: (\S+)\n(?:Published: (.*)\n)?(?:Author: .*\n)?(?:Highlights:\n)?([^]*)$/

const free = {
    search: async (query, signal) => {
        const { text, isError } = await askFree(
            'web_search_exa',
            { query, objective: query, numResults: MAX_RESULTS },
            signal,
        )
        if (isError) throw failed(502)

        return text
            .split(/\n+---\n+(?=Title: )/)
            .map((block) => RESULT.exec(block.trim()))
            .filter(Boolean)
            .map(([, title, url, published, extract]) => ({ title, url, published, text: extract }))
    },

    read: async (url, signal) => {
        const { text, isError } = await askFree(
            'web_fetch_exa',
            { urls: [url], maxCharacters: PAGE_CHARS },
            signal,
        )
        if (isError) return null

        const [header, title] = /^# (.*)\nURL: .*\n/.exec(text) ?? ['', '']
        return { title, text: text.slice(header.length) }
    },
}

const provider = () => (apiKey() ? api : free)

// --- Requests from the browser ---

const toPage = ({ title, url, published, text }, maxChars) => ({
    title:
        String(title || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, MAX_TITLE_LENGTH) || new URL(url).hostname,
    url,
    published: /^\d{4}-\d{2}-\d{2}/.exec(String(published || ''))?.[0] ?? null,
    text: text.trim().slice(0, maxChars),
})

// Runs one Exa request for a browser request, and drops it if the browser goes.
const handle = async (res, task) => {
    const abort = new AbortController()
    const cancel = () => abort.abort()
    res.once('close', cancel)

    try {
        await task(abort.signal)
    } catch (err) {
        if (abort.signal.aborted) return

        console.warn(`[Web] ${new Date().toISOString()} ${err.message}`)
        res.status(502).json({ error: describeFailure(err) })
    } finally {
        res.off('close', cancel)
    }
}

const search = async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : ''

    if (!query || query.length > MAX_QUERY_LENGTH) {
        res.status(400).json({ error: `query must be 1 to ${MAX_QUERY_LENGTH} characters` })
        return
    }

    await handle(res, async (signal) => {
        const results = await provider().search(query, signal)

        res.json({
            results: results
                .filter((r) => isPublicUrl(r.url))
                .slice(0, MAX_RESULTS)
                .map((r) => toPage(r, EXTRACT_CHARS)),
        })
    })
}

const readPage = async (req, res) => {
    const url = req.body?.url

    if (!isPublicUrl(url)) {
        res.status(400).json({ error: 'Only public web pages can be opened.' })
        return
    }

    await handle(res, async (signal) => {
        const page = await provider().read(url, signal)

        if (typeof page?.text !== 'string' || !page.text.trim()) {
            res.status(422).json({ error: 'This page could not be read.' })
            return
        }

        // The address asked for, not one the page was moved to.
        res.json(toPage({ ...page, url }, PAGE_CHARS))
    })
}

export default { search, readPage }
