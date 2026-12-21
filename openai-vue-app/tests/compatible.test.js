import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import chat from '../../server/services/chatService.js'
import models from '../../server/controllers/modelController.js'
import registry from '../../server/services/modelService.js'
import title from '../../server/services/titleService.js'
import { useChatStream } from '../src/composables/useChatStream.js'

// Servers that speak OpenAI's chat completions API, without any network.
const KEY = 'sk-never-shown'

const sink = () =>
    Object.assign(new EventEmitter(), {
        code: 200, text: '', set() {}, setHeader() {}, end() {},
        status(code) { this.code = code; return this },
        json(data) { this.data = data },
        write(chunk) { this.text += chunk },
    })

const list = {
    data: [
        { id: 'sample', meta: { n_ctx: 8192, n_ctx_train: 32768, reasoning_effort: ['off', 'low'] } },
        { id: 'other' },
    ],
}

// Answers with `reply`, a list of events or a whole Response. Returns the requests.
const fakeServer = (t, reply = [], models = list) => {
    process.env.STRATA_REMOTE_URL = 'http://example.invalid:8080/v1/'
    process.env.STRATA_REMOTE_API_KEY = KEY
    t.after(() => {
        delete process.env.STRATA_REMOTE_URL
        delete process.env.STRATA_REMOTE_API_KEY
    })

    const requests = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(init.headers.Authorization, `Bearer ${KEY}`)
        assert.equal(init.redirect, 'error')
        if (url === 'http://example.invalid:8080/v1/models') return Response.json(models)

        assert.equal(url, 'http://example.invalid:8080/v1/chat/completions')
        requests.push(JSON.parse(init.body))
        if (!Array.isArray(reply)) return reply

        const bytes = Buffer.from(
            reply.map((e) => (typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`)).join(''),
        )
        // One byte at a time, so that every possible split happens.
        return new Response(new ReadableStream({
            start(c) {
                for (const byte of bytes) c.enqueue(Uint8Array.of(byte))
                c.close()
            },
        }))
    })
    return requests
}

const delta = (delta, finish = null) => ({ choices: [{ index: 0, delta, finish_reason: finish }] })
const piece = (index, fn, id) => delta({ tool_calls: [{ index, id, function: fn }] })

const ask = async (body = {}) => {
    const res = sink()
    await chat.streamChatCompletion({
        body: {
            provider: 'strata',
            modelKey: 'sample',
            input: [{ role: 'user', content: 'Hello' }],
            ...body,
        },
    }, res)
    const events = res.text.split('\n\n').filter(Boolean).map((frame) => JSON.parse(frame.slice(6)))
    return { res, events, last: events.at(-1) }
}

test('text survives any split, and counts may come in a piece of their own', async t => {
    fakeServer(t, [
        ': keep-alive\n\n',
        delta({ role: 'assistant', content: '' }),
        delta({ reasoning_content: 'private' }),
        delta({ content: 'Hi ☀' }),
        delta({}, 'stop'),
        { choices: [], usage: { prompt_tokens: 9, completion_tokens: 3 } },
        'data: [DONE]\n\n',
    ])
    const { events, last } = await ask()

    assert.equal(events.filter((e) => e.delta).map((e) => e.delta).join(''), 'Hi ☀')
    assert.deepEqual(last.response.usage, { input_tokens: 9, output_tokens: 3 })
    assert.deepEqual(last.response.timing, { loadMs: null, promptMs: null, promptTokens: null, outputMs: null })
    assert.ok(!JSON.stringify(events).includes('private'))
})

test('broken tool arguments reach the model as an error but not the next request', async t => {
    fakeServer(t, [
        piece(0, { name: 'web_search', arguments: '' }, 'a'),
        piece(0, { arguments: '{"query": ' }),
        piece(1, { name: 'web_search', arguments: '{"query":"ok"}' }, 'b'),
        delta({}, 'tool_calls'),
    ])
    const { last: { response } } = await ask({ useWebSearch: true })

    assert.deepEqual(response.output.map((c) => [c.call_id, c.arguments]), [
        ['a', '{"query": '],
        ['b', '{"query":"ok"}'],
    ])
    assert.deepEqual(response.toolMessage.tool_calls.map((c) => c.function.arguments), ['{}', '{"query":"ok"}'])
})

test('a cut-off round runs no tools, and a stream without an end is a failure', async t => {
    fakeServer(t, [piece(0, { name: 'web_search', arguments: '{}' }, 'a'), delta({}, 'length')])
    assert.match((await ask({ useWebSearch: true })).last.error, /length limit/)

    fakeServer(t, [delta({ content: 'Half' })])
    assert.match((await ask()).last.error, /Strata closed the stream before/)
})

test('a model or thinking level the server would silently replace is refused first', async t => {
    const requests = fakeServer(t, [delta({ content: 'Hi' }), delta({}, 'stop')])

    assert.match((await ask({ modelKey: 'missing' })).last.error, /no longer offers missing/)
    assert.match((await ask({ think: 'xhigh' })).last.error, /no thinking level "xhigh"/)
    const res = sink()
    await title.generateTitle({ body: { provider: 'strata', modelKey: 'other', question: 'Hi' } }, res)
    assert.equal(res.code, 502)
    assert.equal(requests.length, 0)

    await ask({ think: 'low' })
    await ask({ think: false })
    await ask()
    assert.deepEqual(requests.map((r) => r.reasoning_effort), ['low', 'none', undefined])
})

test('a model that is not loaded can be chosen, but only a question or a load switches to it', async t => {
    const requests = fakeServer(t, [delta({ content: 'Hi' }), delta({}, 'stop')])
    const call = async (handler, model) => {
        const res = sink()
        await handler({ params: { provider: 'strata' }, body: { model } }, res)
        return res
    }

    const { data } = await call(models.handleDiscover)
    assert.deepEqual(data.models, ['sample', 'other'])
    assert.deepEqual(data.running, [{ name: 'sample', contextWindow: 8192 }])
    assert.deepEqual(Object.keys(data.details), ['sample'])
    const inspected = await call(models.handleInspect, 'other')
    assert.deepEqual([inspected.code, inspected.data.needsLoading], [502, true])
    assert.equal(requests.length, 0)

    assert.equal((await ask({ modelKey: 'other', think: 'low' })).last.type, 'response.completed')
    assert.deepEqual([requests[0].model, requests[0].reasoning_effort], ['other', 'low'])

    const loads = fakeServer(t, Response.json({ choices: [] }))
    assert.deepEqual((await call(models.handleLoad, 'other')).data.running, data.running)
    assert.deepEqual([loads[0].model, loads[0].max_tokens], ['other', 1])
})

test('a model that is still loading has no context yet', async t => {
    fakeServer(t, [], { data: [{ id: 'sample', meta: { n_ctx: 0, n_ctx_train: 0, reasoning_effort: [] } }] })
    const res = sink()
    await models.handleDiscover({ params: { provider: 'strata' } }, res)
    assert.deepEqual(res.data, { models: ['sample'], running: [], details: {} })
})

test('a server that does not describe its models is taken at its word', async t => {
    const requests = fakeServer(t, [delta({ content: 'Hi' }), delta({}, 'stop')], { data: [{ id: 'sample' }] })
    assert.equal((await ask({ think: 'max' })).last.type, 'response.completed')
    assert.equal(requests[0].reasoning_effort, 'max')

    const res = sink()
    await models.handleDiscover({ params: { provider: 'strata' } }, res)
    assert.deepEqual(res.data, { models: ['sample'], running: [], details: {} })
})

test('the context cannot be changed, and unfit tool results are refused', async t => {
    const requests = fakeServer(t)
    const budget = { contextWindow: 8192, defaultMax: 100 }

    assert.equal((await ask({ ollamaBudget: { ...budget, setContext: true } })).res.code, 400)
    assert.equal((await ask({ toolMessages: [{ role: 'tool', content: 'x' }] })).res.code, 400)
    assert.equal(requests.length, 0)
})

test('failures name the cause and never the key or the server\'s own words', async t => {
    const failWith = (status, message) =>
        fakeServer(t, Response.json({ error: { message } }, { status }))

    failWith(401, `wrong key ${KEY}`)
    const { last } = await ask()
    assert.match(last.error, /did not accept the API key/)
    assert.ok(!last.error.includes(KEY))
    failWith(503, 'loading')
    assert.match((await ask()).last.error, /busy or still loading/)
    failWith(503, 'loading other: out of memory at /private/path')
    assert.match((await ask()).last.error, /could not load this model/)
    failWith(400, 'prompt is too long: 9000 tokens, the limit is 8192')
    assert.match((await ask()).last.error, /too long for the context/)
    failWith(500, 'private words')
    assert.match((await ask()).last.error, /HTTP 500/)

    assert.ok(!JSON.stringify(registry.getRegistry()).includes(KEY))
})

test('without an address there is no such provider', async () => {
    assert.ok(!registry.getRegistry().providers.some((p) => p.id === 'strata'))
    assert.equal((await ask()).res.code, 400)
})

test('an uploaded file stays in one place, so that what was read of it can be reused', async t => {
    const requests = fakeServer(t, [delta({ content: 'Hi' }), delta({}, 'stop')])
    const file = { docContext: 'The harbour is closed.', docName: 'notes.txt' }
    const first = [{ role: 'user', content: 'First' }]
    const later = [...first, { role: 'assistant', content: 'Hi' }, { role: 'user', content: 'Second' }]

    await ask({ ...file, input: first })
    await ask({ ...file, input: later, ragContext: '[1] A passage' })
    await ask({ input: first })

    const [one, two, without] = requests.map((r) => r.messages)
    assert.ok(one[0].content.endsWith('**File:** notes.txt\n\nThe harbour is closed.'))
    assert.deepEqual(one[0], two[0])
    assert.deepEqual(two.map((m) => m.role), ['system', 'user', 'assistant', 'user'])
    assert.match(two.at(-1).content, /A passage[^]*### User query:\nSecond$/)
    assert.ok(![...one, ...two].some((m) => m.role !== 'system' && m.content.includes('harbour')))
    assert.ok(!without[0].content.includes('Uploaded Document'))
})

test('a model that wants to search past the limit still finishes its answer', async (t) => {
    // Behaves like the real server: calls are only recognised when tools were given.
    const requests = []
    fakeServer(t)
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (url.endsWith('/models')) return Response.json(list)
        if (url === '/api/chat') {
            const res = sink()
            await chat.streamChatCompletion({ body: JSON.parse(init.body) }, res)
            return new Response(res.text)
        }

        const body = JSON.parse(init.body)
        requests.push(body)
        const refused = body.messages.some((m) => m.role === 'tool' && /"ok":false/.test(m.content))
        const events = refused
            ? [delta({ content: 'The full code.' }, 'stop')]
            : body.tools
              ? [piece(0, { name: 'web_search', arguments: '{"query":"x"}' }, 'c'), delta({}, 'tool_calls')]
              : [delta({ content: '<tool_call><function=web_search>' }, 'stop')]
        return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n')
    })

    let searches = 0
    const result = await useChatStream().send({
        provider: 'strata',
        modelKey: 'sample',
        input: [{ role: 'user', content: 'Check this and rewrite it' }],
        useWebSearch: true,
        onToolCall: async () => ({ ok: true, found: ++searches }),
    })

    assert.equal(searches, 8)
    assert.equal(requests.length, 10)
    assert.equal(result.text, 'The full code.')
    assert.equal(result.stats.unfinished, undefined)
})
