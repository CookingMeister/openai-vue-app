import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import embeddings from '../../server/services/embeddingService.js'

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
