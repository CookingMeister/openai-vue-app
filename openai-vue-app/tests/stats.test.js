import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { useChatStream } from '../src/composables/useChatStream.js'
import { statsRows } from '../src/utils/responseStats.js'
import { streamOllama } from '../../server/services/ollama.js'

const SECOND = 1e9
const done = {
    done: true,
    load_duration: 2 * SECOND,
    prompt_eval_count: 1000,
    prompt_eval_cached_count: 800,
    prompt_eval_duration: SECOND / 2,
    eval_count: 120,
    eval_duration: 4 * SECOND,
}

// Carries Ollama's reply through the real server stream and the real client.
const send = async (t, ...parts) => {
    t.mock.method(globalThis, 'fetch', async (url) => {
        if (url !== '/api/chat') return new Response(parts.map((p) => JSON.stringify(p)).join('\n'))

        let text = ''
        const res = Object.assign(new EventEmitter(), {
            set() {},
            end() {},
            write(chunk) {
                text += chunk
            },
        })
        await streamOllama(res, { provider: 'local', model: 'sample', messages: [], options: {} })
        return new Response(text)
    })

    return useChatStream().send({ input: [], modelKey: 'sample', provider: 'local' })
}

const asObject = (stats) =>
    Object.fromEntries(statsRows(stats).flat().map(({ label, value }) => [label, value]))

test('speeds use Ollama timings and leave cached prompt tokens out', async (t) => {
    const { stats } = await send(t, { message: { content: 'Hi' } }, done)
    const rows = asObject(stats)

    assert.equal(rows['Cached tokens'], '800')
    assert.equal(rows['Prompt tokens / sec'], '400.0')
    assert.equal(rows['Tokens / sec'], '30.0')
    assert.equal(rows['Model load'], '2.0s')
    assert.equal(rows['Reading prompt'], '0.5s')
    assert.equal(rows.Generating, '4.0s')
})

test('no prompt speed is claimed when the server does not report its cache', async (t) => {
    const { prompt_eval_cached_count: _, ...older } = done
    const { stats } = await send(t, { message: { content: 'Hi' } }, older)
    const rows = asObject(stats)

    assert.equal(rows['Prompt tokens / sec'], undefined)
    assert.equal(rows['Reading prompt'], '0.5s')
    assert.equal(rows['Tokens / sec'], '30.0')
})

test('missing counters leave rows out instead of showing NaN', async (t) => {
    const { stats } = await send(t, { message: { content: 'Hi' } }, { done: true })

    assert.doesNotMatch(JSON.stringify(statsRows(stats)), /NaN|Infinity|undefined/)
    assert.equal(asObject(stats)['Tokens / sec'], undefined)
})

test('a reply that was all thinking still reports what it used', async (t) => {
    const failure = await send(t, { message: { thinking: 'hm' } }, done).catch((err) => err)
    const rows = asObject(failure.stats)

    assert.match(failure.message, /no answer/)
    assert.equal(rows['Output tokens'], '120')
    assert.equal(rows['Tokens / sec'], '30.0')
    assert.equal(rows['Time to first text'], undefined)
})

test('stats saved before timings existed still read the same', () => {
    const rows = asObject({ model: 'gpt-x', rounds: 2, outputTokens: 50, genMs: 5000, startTime: 1, completedAt: 8001 })

    assert.equal(rows.Generating, '5.0s')
    assert.equal(rows['Tokens / sec'], '10.0')
    assert.equal(rows['Time to complete'], '8.0s')
    assert.deepEqual(statsRows(null), [])
})
