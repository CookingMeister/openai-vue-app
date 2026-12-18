import test from 'node:test'
import assert from 'node:assert/strict'

import { useChatStream } from '../src/composables/useChatStream.js'

const delta = { type: 'response.output_text.delta', delta: 'Some text' }
const usage = { input_tokens: 5, output_tokens: 9 }

// Runs one turn against a canned event stream, as the proxy would relay it.
const run = (t, ...events) => {
    const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')
    t.mock.method(globalThis, 'fetch', async () => new Response(body))

    return useChatStream().send({ input: [], modelKey: 'sample', onToolCall: () => assert.fail() })
}

test('a finished answer resolves with its text and usage', async (t) => {
    const result = await run(t, delta, { type: 'response.completed', response: { usage } })

    assert.equal(result.text, 'Some text')
    assert.equal(result.stats.outputTokens, 9)
    assert.equal(result.stats.truncated, undefined)
})

test('a turn stopped before it was sent is not sent', async (t) => {
    t.mock.method(globalThis, 'fetch', () => assert.fail('must not be called'))

    const result = await useChatStream().send({ input: [], signal: AbortSignal.abort() })
    assert.equal(result.aborted, true)
    assert.equal(result.text, '')
})

test('failures inside the stream are errors, not empty answers', async (t) => {
    const failed = { type: 'response.failed', response: { error: { message: 'overloaded' } } }

    await assert.rejects(run(t, failed), /overloaded/)
    await assert.rejects(run(t, delta, { type: 'error', message: 'exploded' }), /exploded/)
})

test('a stream without its closing event is an error', async (t) => {
    await assert.rejects(run(t, delta), /closed before the answer was finished/)
})

test('running out of output tokens keeps the answer, flags it and runs no tools', async (t) => {
    const result = await run(t, delta, {
        type: 'response.incomplete',
        response: {
            usage,
            max_output_tokens: 9,
            incomplete_details: { reason: 'max_output_tokens' },
            output: [{ type: 'function_call', call_id: 'c', name: 'x', arguments: '{"q' }],
        },
    })

    assert.equal(result.text, 'Some text')
    assert.equal(result.stats.truncated, true)
    assert.equal(result.stats.outputLimit, 9)
})

test('an answer stopped by the content filter is an error', async (t) => {
    const event = {
        type: 'response.incomplete',
        response: { incomplete_details: { reason: 'content_filter' } },
    }

    await assert.rejects(run(t, delta, event), /content_filter/)
})
