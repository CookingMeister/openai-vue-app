import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { useModels } from '../src/composables/useModels.js'
import { useChatStream } from '../src/composables/useChatStream.js'
import registry from '../../server/services/modelService.js'
import chat from '../../server/services/chatService.js'
import title from '../../server/services/titleService.js'
import { discover } from '../../server/services/ollama.js'

// No HTTP listeners or network: route both sides of fetch in memory.
function sink() {
    return Object.assign(new EventEmitter(), {
        code: 200, text: '', set() {}, setHeader() {}, end() {},
        status(code) { this.code = code; return this },
        json(data) { this.data = data },
        write(chunk) { this.headersSent = true; this.text += chunk },
    })
}

const input = [{ role: 'user', content: 'Hello' }]
const selection = { provider: 'remote', modelKey: 'sample:8b' }

test('manual discovery, streamed chat and title use one profile without OpenAI credentials', async t => {
    const storage = new Map()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
    } })
    delete process.env.OPENAI_API_KEY
    process.env.OLLAMA_REMOTE_URL = 'http://example.invalid:11434/v1/'
    const upstream = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (url === '/api/models') return Response.json(registry.getRegistry())
        const res = sink()
        if (url === '/api/models/remote') {
            await discover({ params: { provider: 'remote' } }, res)
            return Response.json(res.data)
        }
        if (url === '/api/chat') {
            await chat.streamChatCompletion({ body: JSON.parse(init.body) }, res)
            return new Response(res.text, { status: res.code })
        }
        upstream.push(url)
        assert.equal(init.headers.Authorization, undefined)
        if (url.endsWith('/tags')) return Response.json({ models: [{ name: selection.modelKey }] })
        const body = JSON.parse(init.body)
        assert.equal(body.model, selection.modelKey)
        if (!body.stream) return Response.json({ message: { content: '**Greeting**' } })
        assert.deepEqual(body.messages.at(-1), input[0])
        const bytes = Buffer.from('{"message":{"content":"Hi ☀"}}\n{"done":true,"eval_count":2}')
        return new Response(new ReadableStream({ start(c) {
            const split = bytes.indexOf('☀') + 1
            c.enqueue(bytes.subarray(0, split)); c.enqueue(bytes.subarray(split)); c.close()
        } }))
    })
    const models = useModels()
    await models.loadModels()
    assert.equal(upstream.length, 0)
    await models.discoverModels('remote')
    assert.equal(models.provider.value, 'openai')
    models.setModel(selection.modelKey)
    assert.equal(models.provider.value, 'remote')
    assert.deepEqual(JSON.parse(storage.get('chatApp.providerModel')), { provider: 'remote', key: selection.modelKey })
    const result = await useChatStream().send({ ...selection, input })
    assert.equal(result.text, 'Hi ☀')
    assert.equal(result.stats.outputTokens, 2)
    const res = sink()
    await title.generateTitle({ body: { ...selection, question: 'Hello' } }, res)
    assert.deepEqual(res.data, { title: 'Greeting' })
    assert.deepEqual(upstream, ['tags', 'chat', 'chat'].map(path => `http://example.invalid:11434/api/${path}`))
    await models.discoverModels('openai')
    models.setModel(models.registry.defaultModelKey)
    assert.equal(models.provider.value, 'openai')
})

test('unknown profiles and unsupported tools never fall back to OpenAI', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request') })
    for (const extra of [{ provider: 'invalid' }, { useWebSearch: true }, { enableDocumentSearch: true }]) {
        const res = sink()
        await chat.streamChatCompletion({ body: { input, ...selection, ...extra } }, res)
        assert.equal(res.code, 400)
    }
    assert.equal(fetch.mock.callCount(), 0)
})

test('truncated streams signal a failure instead of silently completing', async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response('{"message":{"content":"partial"}}\n'))
    const res = sink()
    await chat.streamChatCompletion({ body: { input, ...selection, provider: 'local' } }, res)
    assert.match(res.text, /provider.error/)
    assert.doesNotMatch(res.text, /response.completed/)
})
