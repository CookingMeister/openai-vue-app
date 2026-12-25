import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { getHistoryTokenBudget, nextHistoryRatio } from '../src/composables/useTokens.js'
import { thinkingValues, useModels, withDetails, withRunning } from '../src/composables/useModels.js'
import { useChatStream } from '../src/composables/useChatStream.js'
import registry from '../../server/services/modelService.js'
import chat from '../../server/services/chatService.js'
import title from '../../server/services/titleService.js'
import { discover, generationOptions, inspectModel, loadModel, readRunning, unloadModel } from '../../server/services/ollama.js'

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
        removeItem: key => storage.delete(key),
    } })
    delete process.env.OPENAI_API_KEY
    process.env.OLLAMA_REMOTE_URL = 'http://example.invalid:11434/v1/'
    const upstream = []
    const options = []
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
        if (url.endsWith('/ps')) return Response.json({ models: [{ model: selection.modelKey, context_length: 131072 }] })
        if (url.endsWith('/tags')) return Response.json({ models: [{ name: selection.modelKey }] })
        const body = JSON.parse(init.body)
        options.push(body.options)
        assert.equal(body.model, selection.modelKey)
        if (!body.stream) return Response.json({ message: { content: '**Greeting**' } })
        assert.deepEqual(body.messages.at(-1), input[0])
        const bytes = Buffer.from('{"message":{"thinking":"private"}}\n{"message":{"content":"Hi ☀"}}\n{"done":true,"eval_count":2}')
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
    assert.equal(models.activeModel.value.contextWindow, 131072)
    assert.equal(models.activeModel.value.loaded, true)
    assert.equal(models.ollamaBudget.value, undefined)
    const budget = { contextWindow: 8192, defaultMax: 2048, setContext: true }
    models.applyConnection('remote', selection.modelKey, models.models.value, budget)
    assert.equal(models.activeModel.value.contextWindow, 8192)
    assert.equal(models.savedBudget('local', selection.modelKey), null)
    assert.equal(upstream.length, 2, 'saving should not probe the server')
    const turn = { ...selection, ollamaBudget: models.ollamaBudget.value }
    const stages = []
    const result = await useChatStream().send({ ...turn, input, onProviderStatus: stage => stages.push(stage) })
    assert.deepEqual(stages, ['waiting', 'connected', 'thinking', 'streaming'])
    assert.equal(result.text, 'Hi ☀')
    assert.equal(result.stats.outputTokens, 2)
    const res = sink()
    await title.generateTitle({ body: { ...turn, question: 'Hello' } }, res)
    assert.deepEqual(options, [{ num_ctx: 8192, num_predict: 2048 }, { num_ctx: 8192, num_predict: 64 }])
    models.applyConnection('remote', selection.modelKey, models.models.value, null)
    assert.equal(models.activeModel.value.contextWindow, 131072)
    assert.equal(models.ollamaBudget.value, undefined)
    assert.deepEqual(res.data, { title: 'Greeting' })
    assert.deepEqual(upstream, ['tags', 'ps', 'chat', 'chat'].map(path => `http://example.invalid:11434/api/${path}`))
    await models.discoverModels('openai')
    models.setModel(models.registry.defaultModelKey)
    assert.equal(models.provider.value, 'openai')
})

test('discovery still lists models when runtime metadata is unavailable', async t => {
    t.mock.method(globalThis, 'fetch', async url => url.endsWith('/tags')
        ? Response.json({ models: [{ name: 'offline' }] }) : new Response(null, { status: 404 }))
    const res = sink()
    await discover({ params: { provider: 'local' } }, res)
    assert.deepEqual(res.data, { models: ['offline'], running: null })
})

test('inspection separates runtime, configured and maximum context', async t => {
    t.mock.method(globalThis, 'fetch', async url => {
        assert.ok(url.endsWith('/api/show'))
        return Response.json({ parameters: 'temperature 0.7\nnum_ctx 16384', capabilities: ['thinking'],
            model_info: { 'general.architecture': 'sample', 'sample.context_length': 262144 } })
    })
    const res = sink()
    await inspectModel({ params: { provider: 'local' }, body: { model: 'sample' } }, res)
    assert.deepEqual(res.data, { configuredContext: 16384, maxContext: 262144,
        thinking: true, thinkingValues: null, thinkingDefault: null })
    assert.equal(withDetails({ runtimeContext: 8192 }, res.data).contextWindow, 8192)
    assert.equal(withDetails({}, res.data).contextWindow, 16384)
    assert.equal(withDetails({}, { maxContext: 262144 }).contextWindow, 4096)
})

test('thinking settings follow what the server lists, or fall back to on and off', async t => {
    let show
    t.mock.method(globalThis, 'fetch', async () => Response.json(show))
    const inspect = async () => {
        const res = sink()
        await inspectModel({ params: { provider: 'local' }, body: { model: 'sample' } }, res)
        return res.data
    }
    show = { thinking: { values: ['low', 'high', 'bad value', 3], default: 'high' } }
    assert.deepEqual(thinkingValues(await inspect()), ['low', 'high'])
    assert.equal((await inspect()).thinkingDefault, 'high')
    show = { thinking: { values: [false] }, capabilities: ['thinking'] }
    assert.deepEqual(thinkingValues(await inspect()), [])
    show = { capabilities: ['completion', 'thinking'] }
    assert.deepEqual(thinkingValues(await inspect()), [true, false])
    show = { capabilities: ['completion'] }
    assert.deepEqual(thinkingValues(await inspect()), [])
    show = {}
    assert.equal(thinkingValues(await inspect()), null)
})

test('only valid thinking settings reach Ollama, and none means the model default', async t => {
    const sent = []
    t.mock.method(globalThis, 'fetch', async (_, init) => {
        sent.push(JSON.parse(init.body))
        return Response.json({ message: { content: 'Hi' }, done: true })
    })
    const send = async think => {
        const res = sink()
        await chat.streamChatCompletion({ body: { input, ...selection, provider: 'local', think } }, res)
        return res.code
    }
    for (const think of [undefined, true, false, 'high']) assert.equal(await send(think), 200)
    assert.deepEqual(sent.map(body => body.think), [undefined, true, false, 'high'])
    assert.ok(!('think' in sent[0]))
    for (const think of [null, 1, {}, 'two words']) assert.equal(await send(think), 400)
    assert.equal(sent.length, 4)
})

test('load state follows the server and an unloaded model keeps its context', async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ models: [{ name: 'a:latest', context_length: 65536 }] }))
    const res = sink()
    await readRunning({ params: { provider: 'local' } }, res)
    assert.deepEqual(res.data.running, [{ name: 'a:latest', contextWindow: 65536 }])
    const loaded = withRunning({ key: 'a', details: null }, 'local', res.data.running)
    assert.equal(loaded.loaded, true)
    assert.equal(loaded.contextWindow, 65536)
    const idle = withRunning(loaded, 'local', [])
    assert.equal(idle.loaded, false)
    assert.equal(idle.contextWindow, 65536)
    // A failed check leaves what was known.
    assert.equal(withRunning(loaded, 'local', null).loaded, true)
    assert.equal(withRunning({ key: 'b' }, 'local', null).loaded, null)
    // The same tag on another server is another model.
    assert.equal(withRunning({ key: 'a' }, 'remote', []).contextWindow, 4096)
    const unknown = sink()
    await readRunning({ params: { provider: 'nope' } }, unknown)
    assert.equal(unknown.code, 400)
})

test('loading a model reveals the context it gets', async t => {
    const sent = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        sent.push([url, init.body && JSON.parse(init.body)])
        return url.endsWith('/api/ps')
            ? Response.json({ models: [{ name: 'fresh:1', context_length: 262144 }] })
            : Response.json({ done: true, done_reason: 'load' })
    })

    const res = sink()
    await loadModel({ params: { provider: 'local' }, body: { model: 'fresh:1' } }, res)
    assert.match(sent[0][0], /\/api\/generate$/)
    assert.deepEqual(sent[0][1], { model: 'fresh:1', stream: false })

    const before = withRunning({ key: 'fresh:1' }, 'local', null)
    const after = withRunning(before, 'local', res.data.running)
    assert.deepEqual([before.contextIsGuess, before.contextWindow], [true, 4096])
    assert.deepEqual([after.contextIsGuess, after.contextWindow], [false, 262144])
    assert.equal(withDetails({ key: 'other:1' }, { configuredContext: 8192 }).contextIsGuess, false)

    const invalid = sink()
    await loadModel({ params: { provider: 'local' }, body: {} }, invalid)
    assert.equal(invalid.code, 400)
})

test('ejecting a model unloads it and reports what is still loaded', async t => {
    const sent = []
    let failing = ''
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        sent.push([url, init.body && JSON.parse(init.body)])
        if (failing && url.endsWith(failing)) return new Response('', { status: 500 })
        return url.endsWith('/api/ps')
            ? Response.json({ models: [{ name: 'other:1', context_length: 8192 }] })
            : Response.json({ done: true, done_reason: 'unload' })
    })
    const eject = async (provider, body) => {
        const res = sink()
        await unloadModel({ params: { provider }, body }, res)
        return res
    }

    const done = await eject('local', { model: 'big:1' })
    assert.match(sent[0][0], /\/api\/generate$/)
    assert.deepEqual(sent[0][1], { model: 'big:1', keep_alive: 0, stream: false })
    assert.deepEqual(done.data.running, [{ name: 'other:1', contextWindow: 8192 }])

    for (failing of ['/api/generate', '/api/ps']) {
        assert.equal((await eject('local', { model: 'big:1' })).code, 502)
    }

    const count = sent.length
    assert.equal((await eject('local', {})).code, 400)
    assert.equal((await eject('strata', { model: 'big:1' })).code, 400)
    assert.equal(sent.length, count)
})

test('an answer gets a quarter of the context, within reason', () => {
    const room = (configuredContext) => withDetails({ key: 'm' }, { configuredContext }).defaultMax

    assert.equal(withDetails({ key: 'm' }).defaultMax, 1024)
    assert.deepEqual([2048, 32768, 262144].map(room), [512, 8192, 16384])
})

test('small contexts retain history and short prompts do not inflate the estimate', () => {
    const budget = getHistoryTokenBudget({ contextWindow: 4096, reservedOutput: 1024, systemPromptTokens: 900 })
    assert.ok(budget > 1000)
    assert.equal(nextHistoryRatio(1, 10, 1100, 900), 1)
    assert.equal(nextHistoryRatio(2, 1000, 1900, 900), 2)
    assert.equal(getHistoryTokenBudget({ contextWindow: 128000 }), 72000)
})

test('token limits are server enforced and context changes are opt-in', () => {
    const budget = { contextWindow: 4096, defaultMax: 512, setContext: false }
    assert.deepEqual(generationOptions(undefined), {})
    assert.deepEqual(generationOptions(budget), { num_predict: 512 })
    const large = { ...budget, contextWindow: 131072, defaultMax: 16384 }
    assert.deepEqual(generationOptions(large), { num_predict: 16384 })
    assert.equal(generationOptions({ ...large, setContext: true, contextWindow: 1048577 }), null)
    for (const invalid of [{ defaultMax: 0 }, { defaultMax: 4096 }, { contextWindow: 1e9 },
        { contextWindow: 3000.5 }, { setContext: 'true' }]) {
        assert.equal(generationOptions({ ...budget, ...invalid }), null)
    }
})

test('unknown profiles and continued OpenAI responses never fall back to OpenAI', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request') })
    for (const extra of [{ provider: 'invalid' }, { previousResponseId: 'resp_1' }]) {
        const res = sink()
        await chat.streamChatCompletion({ body: { input, ...selection, ...extra } }, res)
        assert.equal(res.code, 400)
    }
    assert.equal(fetch.mock.callCount(), 0)
})

test('a silent Ollama gets time to load and read the prompt before timing out', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    t.mock.method(globalThis, 'fetch', (_, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const res = sink()
    const pending = chat.streamChatCompletion({ body: { input, ...selection, provider: 'local' } }, res)
    assert.match(res.text, /waiting/)
    // A 100k-token prompt on a partly offloaded model takes minutes to read.
    t.mock.timers.tick(240000)
    await Promise.resolve()
    assert.doesNotMatch(res.text, /provider.error/)
    t.mock.timers.tick(60000)
    await pending
    assert.match(res.text, /No Ollama data for 285 seconds \(stage: waiting\)/)
})

test('once tokens flow, a two minute gap is a stall', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let started
    const streaming = new Promise(resolve => { started = resolve })
    t.mock.method(globalThis, 'fetch', async (_, { signal }) => new Response(new ReadableStream({ start(c) {
        c.enqueue(Buffer.from('{"message":{"content":"partial"}}\n'))
        signal.addEventListener('abort', () => c.error(signal.reason), { once: true })
    } })))
    const res = sink()
    const write = res.write
    res.write = function (chunk) { write.call(this, chunk); if (/partial/.test(chunk)) started() }
    const pending = chat.streamChatCompletion({ body: { input, ...selection, provider: 'local' } }, res)
    await streaming
    t.mock.timers.tick(120001)
    await pending
    assert.match(res.text, /No Ollama data for 120 seconds \(stage: streaming\)/)
})

test('thinking-only second turn reports the stop reason and retries only on request', async t => {
    const sent = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body)
        if (url === '/api/chat') {
            const res = sink()
            await chat.streamChatCompletion({ body }, res)
            assert.doesNotMatch(res.text, /hidden thoughts/)
            return new Response(res.text)
        }
        sent.push(body)
        return body.think === false
            ? Response.json({ message: { content: 'Answer' }, done: true, done_reason: 'length', eval_count: 1024 })
            : Response.json({ message: { thinking: 'hidden thoughts', content: ' ' }, done: true,
                done_reason: 'length', eval_count: 1024 })
    })
    const turn = { provider: 'local', modelKey: 'sample:8b',
        input: [...input, { role: 'assistant', content: 'Hi' }, { role: 'user', content: 'Next' }],
        ollamaBudget: { contextWindow: 8192, defaultMax: 1024, setContext: false } }
    const stream = useChatStream()
    await assert.rejects(stream.send(turn), { retryWithoutThinking: true, message: /thinking.*length.*1024/ })
    assert.equal(sent.length, 1)
    assert.equal(sent[0].think, undefined)
    const retry = await stream.send({ ...turn, think: false })
    assert.equal(retry.text, 'Answer')
    assert.equal(retry.stats.truncated, true)
    assert.equal(retry.stats.outputLimit, 1024)
    assert.equal(sent[1].think, false)
    assert.deepEqual(sent[1].messages, sent[0].messages)
})

test('running out of memory is named, while loading and halfway through', async t => {
    const error = 'an error was encountered while running the model: CUDA error: out of memory'
    for (const reply of [
        () => new Response(JSON.stringify({ error })),
        () => Response.json({ error }, { status: 500 }),
    ]) {
        t.mock.method(globalThis, 'fetch', async () => reply())
        const res = sink()
        await chat.streamChatCompletion({ body: { ...selection, input } }, res)
        assert.match(res.text + JSON.stringify(res.data ?? ''), /ran out of memory/)
    }
})

test('truncated streams signal a failure instead of silently completing', async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response('{"message":{"content":"partial"}}\n'))
    const res = sink()
    await chat.streamChatCompletion({ body: { input, ...selection, provider: 'local' } }, res)
    assert.match(res.text, /provider.error/)
    assert.doesNotMatch(res.text, /response.completed/)
})
