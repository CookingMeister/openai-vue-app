import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { useChatStream } from '../src/composables/useChatStream.js'
import { getRetrievalRoom } from '../src/composables/useTokens.js'
import chat from '../../server/services/chatService.js'

const CALL = { function: { name: 'search_documents', arguments: { query: 'rates' } } }
const FINAL = { done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 5, eval_duration: 1e9 }

// Runs a turn through the real client and server. `reply` plays Ollama: it gets
// each request and returns its NDJSON parts, or a Response.
const run = async (t, reply, turn = {}) => {
    const requests = []

    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body)

        if (url !== '/api/chat') {
            requests.push(body)
            const parts = reply(body, requests.length)
            return parts instanceof Response
                ? parts
                : new Response(parts.map((p) => JSON.stringify(p)).join('\n'))
        }

        let text = ''
        let code = 200
        const res = Object.assign(new EventEmitter(), {
            set() {},
            end() {},
            status(value) {
                code = value
                return this
            },
            json(data) {
                text = JSON.stringify(data)
            },
            write(chunk) {
                text += chunk
            },
        })
        await chat.streamChatCompletion({ body }, res)
        return new Response(text, { status: code })
    })

    const searches = []
    const result = await useChatStream().send({
        input: [{ role: 'user', content: 'What is the rate?' }],
        modelKey: 'sample',
        provider: 'local',
        enableDocumentSearch: true,
        ragContext: '[1] (source: a.txt)\nAlpha',
        onToolCall: async (name, args) => {
            searches.push({ name, args })
            return { ok: true, context: '[2] Beta' }
        },
        ...turn,
    })

    return { result, requests, searches }
}

test('a local model can search, see the result and then answer', async (t) => {
    const { result, requests, searches } = await run(t, (body, n) =>
        n === 1
            ? [{ message: { thinking: 'hm', content: 'Let me check.' } }, { message: { tool_calls: [CALL] } }, FINAL]
            : [{ message: { content: 'It is 5%.' } }, FINAL],
    )

    assert.deepEqual(searches, [{ name: 'search_documents', args: { query: 'rates' } }])
    assert.equal(result.text, 'Let me check.\n\nIt is 5%.')
    assert.equal(result.stats.rounds, 2)
    assert.equal(result.stats.timing.outputMs, 2000)

    const [assistant, tool] = requests[1].messages.slice(-2)
    assert.equal(assistant.thinking, 'hm')
    assert.equal(assistant.tool_calls[0].function.name, 'search_documents')
    assert.equal(tool.role, 'tool')
    assert.equal(tool.tool_name, 'search_documents')
    assert.equal(tool.tool_call_id, assistant.tool_calls[0].id)
    assert.match(tool.content, /Beta/)
    // The start of the request is unchanged, so Ollama can reuse its cache.
    assert.deepEqual(requests[1].messages.slice(0, -2), requests[0].messages)
})

test('passages travel in the question and the tool has a plain schema', async (t) => {
    const { requests } = await run(t, () => [{ message: { content: 'Hi' } }, FINAL])
    const { messages, tools } = requests[0]

    assert.deepEqual(messages.map((m) => m.role), ['system', 'user'])
    assert.match(messages[1].content, /search_documents[^]*Alpha[^]*What is the rate\?$/)

    const { parameters } = tools[0].function
    assert.deepEqual(parameters.required, ['query'])
    assert.equal(parameters.properties.sources.type, 'array')
    assert.equal(parameters.properties.top_k.type, 'integer')
})

test('a model without tool support still gets the passages', async (t) => {
    const { result, requests } = await run(t, (body) =>
        body.tools
            ? Response.json({ error: 'registry/sample does not support tools' }, { status: 400 })
            : [{ message: { content: 'Alpha it is.' } }, FINAL],
    )

    assert.equal(result.text, 'Alpha it is.')
    assert.match(requests[1].messages[1].content, /Alpha/)
    assert.doesNotMatch(requests[1].messages[1].content, /search_documents/)
})

test('the model knows which documents exist even when no passage matched', async (t) => {
    const reply = () => [{ message: { content: 'Hi' } }, FINAL]
    const turn = { ragContext: '', documentSources: ['README.md', 'odd\nname.txt', 7] }
    const { requests } = await run(t, reply, turn)
    const question = requests[0].messages.at(-1).content

    assert.match(question, /- README\.md\n- odd name\.txt\n\n[^]*Call search_documents/)
    assert.match(question, /What is the rate\?$/)

    const plain = await run(t, reply, { ...turn, enableDocumentSearch: false })
    const unaided = plain.requests[0].messages.at(-1).content
    assert.match(unaided, /README\.md/)
    assert.doesNotMatch(unaided, /search_documents/)
})

test('other errors are not retried without the tool', async (t) => {
    let calls = 0
    const attempt = run(t, () => {
        calls += 1
        return Response.json({ error: 'bad template' }, { status: 400 })
    })

    await assert.rejects(attempt, /HTTP 400/)
    assert.equal(calls, 1)
})

test('a model that keeps searching has to answer in the end', async (t) => {
    const { result, requests, searches } = await run(t, (body) =>
        body.tools
            ? [{ message: { tool_calls: [CALL] } }, FINAL]
            : [{ message: { content: 'Enough.' } }, FINAL],
    )

    // Eight rounds that search, two that are refused, and one without the tool.
    assert.equal(searches.length, 8)
    assert.equal(requests.length, 11)
    assert.equal(result.text, 'Enough.')
    assert.equal(result.stats.unfinished, undefined)
})

test('a model is told when searching is over and can then finish with its tools', async (t) => {
    const isOver = (m) => m.role === 'tool' && /No searches are left/.test(m.content)
    const { result, requests, searches } = await run(t, (body) =>
        body.messages.some(isOver)
            ? [{ message: { content: 'All done.' } }, FINAL]
            : [{ message: { tool_calls: [CALL] } }, FINAL],
    )

    assert.equal(searches.length, 8)
    assert.equal(requests.length, 9)
    assert.ok(requests.at(-1).tools)
    assert.equal(requests.at(-1).messages.filter(isOver).length, 1)
    assert.equal(result.text, 'All done.')
    assert.equal(result.stats.unfinished, undefined)
})

test('an answer that ends in another search is marked as unfinished', async (t) => {
    const lastWords = [
        { content: 'Two more checks.<tool_call>\n<function=search_documents>' },
        { content: 'Two more checks.', tool_calls: [CALL] },
    ]
    for (const message of lastWords) {
        const { result } = await run(t, (body) =>
            body.tools ? [{ message: { tool_calls: [CALL] } }, FINAL] : [{ message }, FINAL],
        )
        assert.equal(result.stats.unfinished, true)
    }
})

test('a model has to answer once its own words have used up the room', async (t) => {
    const rounds = []
    const { requests, searches } = await run(
        t,
        (body) => body.tools
            ? [{ message: { thinking: 'hm', content: '', tool_calls: [CALL] } }, FINAL]
            : [{ message: { content: 'Done' } }, FINAL],
        {
            onToolRound: (message) => {
                rounds.push(message)
                return rounds.length < 2
            },
        },
    )

    assert.equal(rounds[0].thinking, 'hm')
    assert.equal(searches.length, 2)
    assert.deepEqual(requests.map((r) => !!r.tools), [true, true, false])
})

test('without document search no tool is offered', async (t) => {
    const { requests } = await run(t, () => [{ message: { content: 'Hi' } }, FINAL], {
        enableDocumentSearch: false,
        ragContext: '',
    })

    assert.equal(requests[0].tools, undefined)
    assert.equal(requests[0].messages[1].content, 'What is the rate?')
})

test('malformed tool rounds are refused', async (t) => {
    const send = async (toolMessages) => {
        let code = 200
        const res = Object.assign(new EventEmitter(), {
            status(value) {
                code = value
                return this
            },
            json() {},
        })
        const input = [{ role: 'user', content: 'Hi' }]
        await chat.streamChatCompletion({ body: { provider: 'local', modelKey: 'm', input, toolMessages } }, res)
        return code
    }
    t.mock.method(globalThis, 'fetch', () => assert.fail('must not reach Ollama'))

    for (const bad of ['x', [null], [{ role: 'system', content: 'x' }], [{ role: 'tool', content: 'x' }],
        [{ role: 'assistant', content: '', tool_calls: [{}] }]]) {
        assert.equal(await send(bad), 400)
    }
})

test('retrieval room shrinks with the context and never goes negative', () => {
    const base = { reservedOutput: 1024, systemPromptTokens: 700 }

    assert.equal(getRetrievalRoom({ ...base, contextWindow: 2048 }), 0)
    assert.equal(getRetrievalRoom({ ...base, contextWindow: 4096 }), 962)
    assert.equal(getRetrievalRoom({ ...base, contextWindow: 4096, ratio: 2 }), 481)
    assert.ok(getRetrievalRoom({ ...base, contextWindow: 131072 }) > 100000)
})
