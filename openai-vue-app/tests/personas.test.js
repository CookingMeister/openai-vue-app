import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import chat from '../../server/services/chatService.js'
import registry from '../../server/services/modelService.js'
import { readSampling } from '../../server/config/personas.js'
import { APP_RULES, BUILT_IN_PERSONAS } from '../../server/config/systemPrompt.js'

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
} })
storage.set('chatApp.personas', JSON.stringify([
    { id: 'a', name: 'Pirate', prompt: 'Talk like a pirate.', sampling: { temperature: 1.2 } },
    { id: 'broken', name: 'No prompt' },
    null,
]))

// These import through the "@" alias, which only Vite resolves.
let vite, cleanPersona, usePersonas, useModels

before(async () => {
    vite = await createServer({
        root: fileURLToPath(new URL('..', import.meta.url)),
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'custom',
        logLevel: 'error',
    });
    ({ cleanPersona, usePersonas } = await vite.ssrLoadModule('/src/composables/usePersonas.js'));
    ({ useModels } = await vite.ssrLoadModule('/src/composables/useModels.js'))
})

after(() => vite.close())

const [general, cAndPlb] = BUILT_IN_PERSONAS
const withRules = (persona) => ({ role: 'system', content: `${APP_RULES}\n\n${persona}` })

const input = [{ role: 'user', content: 'Hello' }]
const sampling = { temperature: 0.2, top_k: 40 }

// Sends one question to a server that fails, and returns what reached it.
const ask = async (t, body) => {
    process.env.OLLAMA_REMOTE_URL = 'http://example.invalid:11434'
    process.env.STRATA_REMOTE_URL = 'http://example.invalid:8080'
    t.after(() => {
        delete process.env.OLLAMA_REMOTE_URL
        delete process.env.STRATA_REMOTE_URL
    })
    let sent = null
    t.mock.method(console, 'warn', () => {})
    t.mock.method(console, 'info', () => {})
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'sample' }] })
        sent = JSON.parse(init.body)
        return new Response('', { status: 500 })
    })
    const res = Object.assign(new EventEmitter(), {
        code: 200, set() {}, write() {}, end() {},
        status(code) { this.code = code; return this },
        json(data) { this.data = data },
    })
    await chat.streamChatCompletion({ body: { provider: 'remote', modelKey: 'sample', input, ...body } }, res)
    return { sent, res }
}

test('a persona follows the rules of the app and sets the sampling, on either kind of server', async (t) => {
    const persona = { systemPrompt: ' Be brief. ', sampling }
    const budget = { contextWindow: 8192, defaultMax: 512, setContext: false }

    const ollama = (await ask(t, { ...persona, ollamaBudget: budget })).sent
    assert.deepEqual(ollama.messages, [withRules('Be brief.'), ...input])
    assert.deepEqual(ollama.options, { num_predict: 512, ...sampling })

    const strata = (await ask(t, { ...persona, provider: 'strata' })).sent
    assert.deepEqual(strata.messages, [withRules('Be brief.'), ...input])
    assert.equal(strata.temperature, 0.2)
    assert.equal(strata.top_k, 40)
})

test('without a persona the default one is sent and the sampling is left alone', async (t) => {
    const { sent } = await ask(t, {})
    assert.deepEqual(sent.messages[0], withRules(general.prompt))
    assert.deepEqual(sent.options, {})
})

test('an empty persona leaves the rules of the app, and an attached file follows them', async (t) => {
    const rules = { role: 'system', content: APP_RULES }
    assert.deepEqual((await ask(t, { systemPrompt: ' ' })).sent.messages, [rules, ...input])

    const { messages } = (await ask(t, { systemPrompt: '', docContext: 'Rates', docName: 'r.txt' })).sent
    assert.ok(messages[0].content.startsWith(`${APP_RULES}\n\n### Uploaded Document`))
    assert.match(messages[0].content, /Rates$/)
})

test('OpenAI gets the system prompt once, and never the sampling, which its models refuse', () => {
    const payload = chat.buildPayload({ modelKey: 'none', input, systemPrompt: 'Be brief.', sampling })
    assert.deepEqual(payload.input, [{ role: 'system', content: 'Be brief.' }, ...input])
    assert.ok(!('temperature' in payload) && !('sampling' in payload))

    // The rounds after the first carry only the results of a tool.
    const results = [{ type: 'function_call_output', call_id: 'c', output: '{}' }]
    const round = chat.buildPayload({ modelKey: 'none', input: results, previousResponseId: 'r', systemPrompt: 'Be brief.' })
    assert.deepEqual(round.input, results)
})

test('a persona the server cannot use is refused before anything is sent', async (t) => {
    const refused = [
        { systemPrompt: 5 },
        { systemPrompt: null },
        { systemPrompt: 'x'.repeat(100001) },
        { sampling: { temperature: 3 } },
        { sampling: { temperature: '1' } },
        { sampling: { top_k: 1.5 } },
        { sampling: { num_ctx: 1000000 } },
        { sampling: null },
    ]
    for (const body of refused) {
        const { sent, res } = await ask(t, body)
        assert.equal(res.code, 400, JSON.stringify(body).slice(0, 60))
        assert.equal(sent, null)
    }
    assert.deepEqual(readSampling({ temperature: 0, top_p: 1 }), { temperature: 0, top_p: 1 })
})

test('stored personas are read back without the damaged ones, and chats can differ', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => Response.json(registry.getRegistry()))
    await useModels().loadModels()
    const { personas, activePersona, choosePersona, showPersona, savePersonas } = usePersonas()
    assert.deepEqual(personas.value.map((p) => p.name), ['Default', 'C and PL/B', 'Pirate'])
    assert.equal(activePersona.value.prompt, general.prompt)

    choosePersona('a')
    assert.equal(activePersona.value.name, 'Pirate')
    showPersona('default')
    assert.equal(activePersona.value.name, 'Default')
    showPersona()
    assert.equal(activePersona.value.name, 'Pirate', 'a new chat starts with the last choice')

    assert.equal(savePersonas([]), true)
    assert.equal(activePersona.value.name, 'Default', 'its persona is gone')
    assert.equal(storage.get('chatApp.personas'), '[]')
})

test('what the form holds is made fit to send', () => {
    const { personaLimits } = registry.getRegistry()
    const persona = cleanPersona({
        id: 'x', name: '  ', prompt: ' Hi \n',
        sampling: { temperature: 9, top_p: '', top_k: 12.6, min_p: 0, other: 1 },
    }, personaLimits)

    assert.deepEqual(persona, {
        id: 'x', name: 'Untitled persona', prompt: 'Hi',
        sampling: { temperature: 2, top_k: 13, min_p: 0 },
    })
    assert.ok(readSampling(persona.sampling))
})

test('the C and PL/B rules are in their own persona, and the default has none of them', () => {
    assert.match(cAndPlb.prompt, /Sunbelt PLB/)
    assert.match(cAndPlb.prompt, /C89[^]*Allman[^]*return\( value \);/)
    assert.doesNotMatch(general.prompt + APP_RULES, /PL\/?B|C89|Allman/)
})
