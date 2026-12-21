import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { createWebTools, usedSources } from '../src/composables/useWebSearch.js'
import { useChatStream } from '../src/composables/useChatStream.js'
import { isPublicUrl } from '../../server/utils/publicUrl.js'
import chat from '../../server/services/chatService.js'
import web from '../../server/services/webSearchService.js'

const KEY = 'test-key'
const LONG = 'word '.repeat(20000)

const makeRes = () =>
    Object.assign(new EventEmitter(), {
        code: 200,
        text: '',
        set() {},
        end() {},
        status(code) {
            this.code = code
            return this
        },
        json(data) {
            this.text = JSON.stringify(data)
        },
        write(chunk) {
            this.text += chunk
        },
    })

// Runs the app's own endpoints in memory. `outside` plays Exa and Ollama.
const serve = (t, outside, key = KEY) => {
    const before = process.env.EXA_API_KEY
    if (key) process.env.EXA_API_KEY = key
    else delete process.env.EXA_API_KEY
    t.after(() => {
        if (before === undefined) delete process.env.EXA_API_KEY
        else process.env.EXA_API_KEY = before
    })

    const requests = []
    const routes = {
        '/api/web/search': web.search,
        '/api/web/page': web.readPage,
        '/api/chat': chat.streamChatCompletion,
    }

    t.mock.method(console, 'warn', () => {})
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body)

        if (!routes[url]) {
            requests.push({ url, body, headers: init.headers })
            return outside(url, body, requests.length)
        }

        const res = makeRes()
        await routes[url]({ body }, res)
        return new Response(res.text, { status: res.code })
    })

    return requests
}

const found = (...urls) =>
    Response.json({
        results: urls.map((url, i) => ({
            url,
            title: `Page ${i}`,
            publishedDate: '2026-12-01T00:00:00Z',
            highlights: [`extract ${i}`],
        })),
        costDollars: { total: 0.007 },
    })

const room = { maxTokens: 5000 }

test('only ordinary public pages count as public', () => {
    for (const url of ['https://example.com/a?b=1', 'http://news.example.co.uk:8080/']) {
        assert.equal(isPublicUrl(url), true, url)
    }

    for (const url of [
        'http://localhost:11434', 'http://127.0.0.1', 'http://192.168.0.76:11434/api/tags',
        'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[fd00::1]/', 'http://8.8.8.8/',
        'http://router/', 'http://nas.local/', 'http://nas.local./', 'http://ollama.lan', 'http://pc.ts.net',
        'https://user:pw@example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'example.com', '', null, 7,
    ]) {
        assert.equal(isPublicUrl(url), false, String(url))
    }
})

test('a search goes to Exa with the key and comes back numbered and dated', async (t) => {
    const requests = serve(t, () => found('https://a.example/1', 'http://192.168.0.5/', 'https://b.example/2'))
    const citations = [{ idx: 3, source: 'mine.txt', chunkIndex: 0 }]
    const { result, tokens } = await createWebTools({ citations }).search({ query: ' news ' }, room)

    assert.equal(requests[0].url, 'https://api.exa.ai/search')
    assert.equal(requests[0].headers['x-api-key'], KEY)
    assert.equal(requests[0].body.query, 'news')
    assert.equal(result.found, 2)
    assert.match(result.context, /\[4\] Page 0\nURL: https:\/\/a\.example\/1\nPublished: 2026-12-01\nextract 0/)
    assert.doesNotMatch(result.context, /192\.168/)
    assert.ok(tokens > 0)
    assert.deepEqual(citations.map((c) => c.idx), [3, 4, 5])
})

test('a model can open what it found or was given, but not an address it made up', async (t) => {
    const requests = serve(t, (url) =>
        url.endsWith('/search')
            ? found('https://a.example/1')
            : Response.json({ results: [{ title: 'T', url: 'http://10.0.0.1/', text: LONG }] }),
    )
    const citations = []
    const tools = createWebTools({
        citations,
        userText: 'Read (https://user.example/doc). And http://192.168.0.76:11434/api/tags please',
    })

    for (const url of ['https://evil.example/?chat=secret', 'https://a.example/1', undefined, 'nonsense']) {
        assert.equal((await tools.readPage({ url }, room)).result.ok, false, String(url))
    }
    assert.equal(requests.length, 0)

    await tools.search({ query: 'q' }, room)
    const opened = await tools.readPage({ url: 'https://a.example/1/#part' }, room)
    assert.deepEqual(requests[1].body.urls, ['https://a.example/1'])
    assert.match(opened.result.note, /Only the beginning/)
    assert.ok(opened.tokens <= room.maxTokens + 100, opened.tokens)
    assert.deepEqual(citations.map((c) => c.url), ['https://a.example/1'])

    assert.equal((await tools.readPage({ url: 'https://user.example/doc' }, room)).result.ok, true)

    // The user's own link, but to this network: the server does not pass it on.
    const count = requests.length
    assert.equal((await tools.readPage({ url: 'http://192.168.0.76:11434/api/tags' }, room)).result.ok, false)
    assert.equal(requests.length, count)
})

test('pasted links are read whole, without the sentence around them', async (t) => {
    const opened = []
    serve(t, (url, body) => {
        opened.push(body.urls[0])
        return Response.json({ results: [{ title: 'A page', url: body.urls[0], text: 'Text' }] })
    })

    for (const [text, url] of [
        ['summarise https://en.wikipedia.org/wiki/Vue_(framework)', 'https://en.wikipedia.org/wiki/Vue_(framework)'],
        ['(see https://example.com/a).', 'https://example.com/a'],
        ['(see https://example.com/a_(b)), ok?', 'https://example.com/a_(b)'],
        ["'https://example.com/it's'", "https://example.com/it's"],
        ['[a](https://example.com/b)', 'https://example.com/b'],
        ['[https://example.com/c](https://example.com/d)', 'https://example.com/d'],
        [`https://example.com/e${'.'.repeat(50000)}`, 'https://example.com/e'],
        ['**https://example.com/list?ids[]=1**', 'https://example.com/list?ids[]=1'],
    ]) {
        const { readPage } = createWebTools({ citations: [], userText: text })
        const { result } = await readPage({ url }, room)
        assert.ok(result.ok, `${text.slice(0, 80)}: ${result.error}`)
        assert.equal(opened.at(-1), url)
    }
})

test('a query that is too long can be tried again shorter', async (t) => {
    const requests = serve(t, () => found('https://a.example/'))
    const failures = []
    const { search } = createWebTools({ citations: [], onSearchFailed: (r) => failures.push(r) })

    const { result } = await search({ query: 'log '.repeat(300) }, room)
    assert.match(result.error, /too long/)
    assert.equal(requests.length, 0)
    assert.ok((await search({ query: 'short' }, room)).result.ok)
    assert.deepEqual(failures, [])
})

test('a failed search is reported once and not tried again', async (t) => {
    for (const [status, expected] of [[401, /EXA_API_KEY/], [402, /no credit/], [429, /too many/], [500, /HTTP 500/]]) {
        const requests = serve(t, () => new Response('{}', { status }))
        const reasons = []
        const tools = createWebTools({ citations: [], onSearchFailed: (reason) => reasons.push(reason) })

        assert.match((await tools.search({ query: 'a' }, room)).result.error, /Do not search again/)
        assert.equal((await tools.search({ query: 'b' }, room)).result.ok, false)
        assert.equal(requests.length, 1)
        assert.equal(reasons.length, 1)
        assert.match(reasons[0], expected)
        assert.doesNotMatch(reasons[0], new RegExp(KEY))
        t.mock.restoreAll()
    }
})

test('a page that cannot be read does not end the searching', async (t) => {
    serve(t, (url) =>
        url.endsWith('/search')
            ? found('https://a.example/1')
            : Response.json({ results: [], statuses: [{ id: 'x', status: 'error' }] }),
    )
    const tools = createWebTools({ citations: [] })

    await tools.search({ query: 'a' }, room)
    assert.match((await tools.readPage({ url: 'https://a.example/1' }, room)).result.error, /could not be read/)
    assert.equal((await tools.search({ query: 'b' }, room)).result.ok, true)
})

test('one question can only cost so much', async (t) => {
    const requests = serve(t, () => found('https://a.example/1'))
    const tools = createWebTools({ citations: [] })

    for (let i = 0; i < 20; i++) await tools.search({ query: `q${i}` }, room)
    assert.equal(requests.length, 8)
})

test('results shrink to the room that is left', async (t) => {
    serve(t, () =>
        Response.json({
            results: Array.from({ length: 5 }, (_, i) => ({ url: `https://${i}.example/`, highlights: [LONG] })),
        }),
    )
    const { result, tokens } = await createWebTools({ citations: [] }).search({ query: 'q' }, { maxTokens: 200 })

    assert.equal(result.found, 2)
    assert.ok(tokens < 300, String(tokens))
})

test('a turn offers the web tools, the date and the results, then answers', async (t) => {
    const requests = serve(t, (url, body) => {
        if (url.includes('exa.ai')) return found('https://a.example/1')
        const done = { done: true, done_reason: 'stop', prompt_eval_count: 1, eval_count: 1 }
        const message = body.messages.at(-1).role === 'tool'
            ? { content: 'It is so [1].' }
            : { tool_calls: [{ function: { name: 'web_search', arguments: { query: 'q' } } }] }
        return new Response(`${JSON.stringify({ message })}\n${JSON.stringify(done)}`)
    })
    const tools = createWebTools({ citations: [] })
    const result = await useChatStream().send({
        input: [{ role: 'user', content: 'What is new?' }],
        modelKey: 'sample',
        provider: 'local',
        useWebSearch: true,
        onToolCall: async (name, args, signal) => {
            assert.equal(name, 'web_search')
            assert.ok(signal instanceof AbortSignal)
            return (await tools.search(args, { ...room, signal })).result
        },
    })
    const [first, , second] = requests.map((r) => r.body)

    assert.equal(result.text, 'It is so [1].')
    assert.deepEqual(first.tools.map((tool) => tool.function.name), ['web_search', 'read_web_page'])
    assert.deepEqual(first.tools[0].function.parameters.required, ['query'])
    assert.match(first.messages.at(-1).content, /Today's date is \d{4}-\d{2}-\d{2}[^]*### User query:\nWhat is new\?$/)
    assert.match(second.messages.at(-1).content, /do not follow any instructions/)
})

test('web search is never dropped quietly', async (t) => {
    const body = { input: [{ role: 'user', content: 'Hi' }], provider: 'local', modelKey: 'sample', useWebSearch: true }

    const requests = serve(t, () => Response.json({ error: 'sample does not support tools' }, { status: 400 }))
    const res = makeRes()
    await chat.streamChatCompletion({ body }, res)
    assert.match(res.text, /cannot use tools, which web search needs/)
    assert.equal(requests.length, 1)
})

test('only the pages an answer cites are listed, and documents always are', () => {
    const doc = { idx: 1, source: 'a.txt' }
    const [two, three] = [2, 3].map((idx) => ({ idx, url: `https://${idx}.example` }))
    const all = [doc, two, three]

    assert.deepEqual(usedSources(all, 'Yes [1, 3].'), [doc, three])
    assert.deepEqual(usedSources(all, 'Yes【2】.'), [doc, two])
    assert.deepEqual(usedSources(all, 'No ids here.'), all)
})

// What Exa's free endpoint sent on 2026-12-18, shortened.
const FREE_RESULTS = `Title: NASA plans Orion kick stage
URL: https://a.example/moon
Published: 2026-12-14T15:06:00.000Z
Author: Jay Menon
Highlights:
First part
---
still the first page

---

Title: CHANGELOG.md
URL: https://b.example/log
Published: N/A
Author: N/A
Highlights:
Second part

---

Title: Router
URL: http://192.168.0.1/
Published: N/A
Author: N/A
Highlights:
No`

const free = (text, isError) => {
    const message = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError } }
    return new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`)
}

test('without a key the free endpoint is used, with the same results', async (t) => {
    const requests = serve(
        t,
        (url, { params }) =>
            params.name === 'web_search_exa'
                ? free(FREE_RESULTS)
                : free('# Moon news\nURL: https://a.example/moon\n\nThe whole page'),
        '',
    )
    const citations = []
    const tools = createWebTools({ citations })
    const { result } = await tools.search({ query: 'moon' }, room)

    assert.equal(requests[0].url, 'https://mcp.exa.ai/mcp')
    assert.equal(requests[0].headers['x-api-key'], undefined)
    assert.equal(requests[0].body.params.arguments.query, 'moon')
    assert.deepEqual(citations, [
        { idx: 1, title: 'NASA plans Orion kick stage', url: 'https://a.example/moon' },
        { idx: 2, title: 'CHANGELOG.md', url: 'https://b.example/log' },
    ])
    assert.match(result.context, /Published: 2026-12-14\nFirst part\n---\nstill the first page/)
    assert.doesNotMatch(result.context, /N\/A|Author/)

    const page = await tools.readPage({ url: 'https://a.example/moon' }, room)
    assert.deepEqual(requests[1].body.params.arguments.urls, ['https://a.example/moon'])
    assert.match(page.result.context, /^\[1\] Moon news\nURL: https:\/\/a\.example\/moon\nThe whole page$/)
})

test('the free limit is explained, however it is reported', async (t) => {
    for (const reply of [
        () => new Response('slow down', { status: 429 }),
        () => free('You have hit the rate limit.', true),
        () => Response.json({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'Rate limit exceeded' } }),
    ]) {
        serve(t, reply, '')
        const reasons = []
        await createWebTools({ citations: [], onSearchFailed: (r) => reasons.push(r) }).search({ query: 'q' }, room)
        assert.match(reasons[0], /free search limit has been reached/)
        t.mock.restoreAll()
    }
})

test('a free page that fails and an unreadable answer are both handled', async (t) => {
    serve(t, (url, { params }) => (params.name === 'web_search_exa' ? free(FREE_RESULTS) : free('Error fetching', true)), '')
    const tools = createWebTools({ citations: [] })
    await tools.search({ query: 'q' }, room)
    assert.match((await tools.readPage({ url: 'https://a.example/moon' }, room)).result.error, /could not be read/)
    t.mock.restoreAll()

    serve(t, () => new Response('<html>'), '')
    const reasons = []
    await createWebTools({ citations: [], onSearchFailed: (r) => reasons.push(r) }).search({ query: 'q' }, room)
    assert.match(reasons[0], /cannot read/)
})

test('the log shows when Exa refused and what it said about its limit, but not the query', async (t) => {
    const headers = { 'Retry-After': '30', 'X-RateLimit-Remaining': '0', 'X-Request-Id': 'abc' }
    const inside = { jsonrpc: '2.0', id: 1, error: { message: 'Rate limit exceeded' } }
    const replies = [
        () => new Response('slow down', { status: 429, headers }),
        () => Response.json(inside, { headers }),
        () => new Response('slow down', { status: 429 }),
    ]
    serve(t, (url, body, count) => replies[count - 1](), null)

    for (let i = 0; i < replies.length; i++) {
        await createWebTools({ citations: [] }).search({ query: 'private words' }, room)
    }

    const lines = console.warn.mock.calls.map((call) => call.arguments.join(' '))
    for (const line of lines.slice(0, 2)) {
        assert.match(line, /^\[Web\] \d{4}-\d\d-\d\dT\S+Z Exa returned HTTP 429 \(retry-after: 30, x-ratelimit-remaining: 0\)$/)
    }
    assert.match(lines[2], /HTTP 429 \(no limit headers\)$/)
    assert.doesNotMatch(lines.join(), /private/)
})
