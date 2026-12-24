import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import axios from '../../server/node_modules/axios/index.js'
import { getEmbedder as getServerEmbedder } from '../../server/config/embeddings.js'
import chat from '../../server/services/chatService.js'
import embeddings from '../../server/services/embeddingService.js'
import { canEmbed, getEmbedder } from '../src/utils/embedders.js'

const makeRes = () =>
    Object.assign(new EventEmitter(), {
        code: 200,
        status(code) {
            this.code = code
            return this
        },
        json(data) {
            this.data = data
        },
    })

const send = async (body, res = makeRes()) => {
    await embeddings.createEmbeddings({ body }, res)
    return res
}

test('text is embedded by the local Ollama on the CPU, with the prompts the model expects', async (t) => {
    const sent = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body)
        sent.push({ url, body })
        return Response.json({ embeddings: body.input.map(() => [1, 0]) })
    })

    const reply = await send({ input: ['What is it?'], kind: 'query' })
    await send({ input: ['Alpha', 'Beta'], kind: 'document', title: 'a\nb.txt' })
    await send({ input: ['Alpha'], kind: 'document' })

    assert.deepEqual(reply.data, { model: 'embeddinggemma-2:270m', embeddings: [[1, 0]] })
    assert.match(sent[0].url, /^http:\/\/127\.0\.0\.1:11434\/api\/embed$/)
    assert.equal(sent[0].body.options.num_gpu, 0)
    // Only a question may be cut short.
    assert.deepEqual(sent.map(({ body }) => body.truncate), [true, false, false])
    assert.deepEqual(sent.map(({ body }) => body.input), [
        ['task: search result | query: What is it?'],
        ['title: a b.txt | text: Alpha', 'title: a b.txt | text: Beta'],
        ['title: none | text: Alpha'],
    ])
})

const OPENAI_KEY = 'sk-test'
const withOpenAI = (t, reply) => {
    const before = process.env.OPENAI_API_KEY
    process.env.OPENAI_API_KEY = OPENAI_KEY
    t.after(() => {
        if (before === undefined) delete process.env.OPENAI_API_KEY
        else process.env.OPENAI_API_KEY = before
    })
    t.mock.method(console, 'warn', () => {})
    t.mock.method(globalThis, 'fetch', () => assert.fail('must not reach Ollama'))
    return t.mock.method(axios, 'post', reply)
}

test('OpenAI embeds the plain text, and each vector goes with its own', async (t) => {
    const post = withOpenAI(t, async () => ({
        status: 200,
        data: { data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] },
    }))
    const { data } = await send({ provider: 'openai', input: ['Alpha', 'Beta'], kind: 'document', title: 'a.txt' })
    assert.deepEqual(data, { model: 'text-embedding-3-small', embeddings: [[1], [2]] })

    const [url, body, { headers }] = post.mock.calls[0].arguments
    assert.equal(url, 'https://api.openai.com/v1/embeddings')
    assert.deepEqual(body, { model: 'text-embedding-3-small', input: ['Alpha', 'Beta'], encoding_format: 'float' })
    assert.equal(headers.Authorization, `Bearer ${OPENAI_KEY}`)
})

test('a long question to OpenAI is cut short, but never a passage', async (t) => {
    const post = withOpenAI(t, async (url, { input }) => ({
        status: 200, data: { data: input.map((_, index) => ({ index, embedding: [1] })) },
    }))
    const long = 'word '.repeat(9000)
    await send({ provider: 'openai', input: [long], kind: 'query' })
    await send({ provider: 'openai', input: [long], kind: 'document' })
    const [query, passage] = post.mock.calls.map((c) => c.arguments[1].input[0])

    assert.ok(query.length > 15000 && query.length < 25000)
    assert.equal(passage, long)
})

test('failures of OpenAI reach the user, and nothing else is tried', async (t) => {
    let reply
    withOpenAI(t, async () => reply())
    const failure = async (next) => {
        reply = next
        const { code, data } = await send({ provider: 'openai', input: ['x'], kind: 'document' })
        assert.equal(code, 502)
        return data.error
    }
    const refuse = (message) => () => ({ status: 400, data: { error: { message } } })

    assert.match(await failure(refuse('Incorrect API key')), /Incorrect API key/)
    assert.match(await failure(refuse("This model's maximum context length is 8192 tokens")), /Chunk Size/)
    assert.match(await failure(() => { throw new Error('offline') }), /Cannot reach OpenAI.*RAG Settings/)
    assert.match(await failure(() => ({ status: 200, data: {} })), /Unexpected/)
    delete process.env.OPENAI_API_KEY
    assert.match(await failure(() => assert.fail('called without a key')), /OPENAI_API_KEY is not configured/)
})

test('a remote Ollama is asked only when it is chosen and set up', async (t) => {
    const urls = []
    t.mock.method(globalThis, 'fetch', async (url) => {
        urls.push(url)
        return Response.json({ embeddings: [[1]] })
    })
    const body = { provider: 'remote', input: ['x'], kind: 'query' }

    assert.equal((await send(body)).code, 400)
    process.env.OLLAMA_REMOTE_URL = 'http://ollama.example:11434'
    t.after(() => delete process.env.OLLAMA_REMOTE_URL)
    assert.equal((await send(body)).code, 200)
    assert.deepEqual(urls, ['http://ollama.example:11434/api/embed'])

    for (const provider of ['strata', 'constructor', null]) {
        assert.equal((await send({ ...body, provider })).code, 400, String(provider))
    }
})

test('the app and the server name the same models', () => {
    for (const provider of ['local', 'remote', 'openai']) {
        assert.ok(canEmbed(provider))
        assert.equal(getEmbedder(provider).model, getServerEmbedder(provider).model)
        assert.ok(getEmbedder(provider).minSim < getServerEmbedder(provider).weakScore)
    }
    assert.equal(canEmbed('strata'), false)
})

test('the model judges scores by the scale of the embedding model', () => {
    const instructions = (embeddingProvider) => {
        const { input } = chat.buildPayload({
            input: [{ role: 'user', content: 'Hi' }], ragContext: '[1] x', enableDocumentSearch: true, embeddingProvider,
        })
        return JSON.stringify(input)
    }
    assert.match(instructions('openai'), /below about 0\.40, call/)
    for (const provider of ['local', undefined, 'toString']) {
        assert.match(instructions(provider), /below about 0\.65, call/)
    }
    assert.doesNotMatch(instructions('openai'), /WEAK_SCORE/)
})

test('failures say what to do about them', async (t) => {
    let reply
    t.mock.method(globalThis, 'fetch', async () => reply())
    const failure = async (next) => {
        reply = next
        const { code, data } = await send({ input: ['x'], kind: 'query' })
        assert.equal(code, 502)
        return data.error
    }

    assert.match(await failure(() => new Response('', { status: 404 })), /ollama pull embeddinggemma-2:270m/)
    assert.match(await failure(() => Promise.reject(new TypeError('fetch failed'))), /Cannot reach Ollama/)
    assert.match(await failure(() => Response.json({ embeddings: [] })), /Unexpected/)
})

test('a passage that is too long is an error, not half an index', async (t) => {
    t.mock.method(console, 'warn', () => {})
    t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ error: 'the input length exceeds the context length' }, { status: 400 }))

    const { code, data } = await send({ input: ['x'], kind: 'document' })
    assert.equal(code, 502)
    assert.match(data.error, /too long.*Chunk Size/)
})

test('embedding ends when the browser stops waiting', async (t) => {
    t.mock.method(globalThis, 'fetch', (url, { signal }) =>
        new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason))
        }))

    const res = makeRes()
    const sending = send({ input: ['x'], kind: 'query' }, res)
    res.emit('close')
    await sending
    assert.equal(res.data, undefined)
})

test('malformed embedding requests never reach Ollama', async (t) => {
    t.mock.method(globalThis, 'fetch', () => assert.fail('must not be called'))

    for (const body of [undefined, { input: 'x', kind: 'query' }, { input: [], kind: 'query' },
        { input: [' '], kind: 'query' }, { input: ['x'] }, { input: ['x'], kind: 'toString' },
        { input: Array(65).fill('x'), kind: 'document' }]) {
        assert.equal((await send(body)).code, 400)
    }
})
