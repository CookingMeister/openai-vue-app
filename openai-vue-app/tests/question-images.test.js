import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'

import chat from '../../server/services/chatService.js'
import { sanitizeHistoryForOpenAI } from '../../server/utils/history.js'
import { estimateContextUsage, selectHistoryForRequest } from '../src/composables/useTokens.js'
import { estimateImageTokens, withImageData } from '../src/utils/attachedImages.js'

const PNG = 'data:image/png;base64,aGk='
const JPEG = 'data:image/jpeg;base64,aGk='
const about = (content, ...images) => ({ role: 'user', content, images })
const answer = { role: 'assistant', content: 'A cat.' }

// Runs a question past a fake server on the user's network. `reply` answers each path.
const ask = async (t, provider, input, reply) => {
    process.env.OLLAMA_REMOTE_URL = 'http://example.invalid:11434'
    process.env.STRATA_REMOTE_URL = 'http://example.invalid:8080'
    t.after(() => {
        delete process.env.OLLAMA_REMOTE_URL
        delete process.env.STRATA_REMOTE_URL
    })
    const chats = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = init.body && JSON.parse(init.body)
        if (url.includes('chat')) chats.push(body.messages)
        return reply(url, body)
    })
    const res = Object.assign(new EventEmitter(), {
        text: '', set() {}, end() {}, write(chunk) { this.text += chunk },
        status: () => assert.fail('refused'),
    })
    await chat.streamChatCompletion({ body: { provider, modelKey: 'm', input } }, res)
    return { chats, last: JSON.parse(res.text.trim().split('\n\n').at(-1).slice(6)) }
}

test('OpenAI gets the images of each question as parts of it', () => {
    const { input } = chat.buildPayload({ input: [about('What is it?', PNG, JPEG), answer, { role: 'user', content: 'Sure?' }] })

    assert.deepEqual(input[1], { role: 'user', content: [
        { type: 'input_text', text: 'What is it?' },
        { type: 'input_image', image_url: PNG, detail: 'auto' },
        { type: 'input_image', image_url: JPEG, detail: 'auto' },
    ] })
    assert.deepEqual(input.slice(2), [answer, { role: 'user', content: 'Sure?' }])
})

test('an image can only be data, and only in a question', () => {
    const [question, reply] = sanitizeHistoryForOpenAI([
        about('Look', 'http://192.168.1.1/admin', 'data:text/html;base64,aGk=', 7, PNG),
        { ...answer, images: [PNG] },
    ])
    assert.deepEqual(question.images, [PNG])
    assert.deepEqual(reply, answer)
})

const OLLAMA_ANSWER = '{"message":{"content":"Hi"}}\n{"done":true,"done_reason":"stop"}\n'
const ollama = (capabilities) => (url) =>
    url.endsWith('/show')
        ? (capabilities ? Response.json({ capabilities }) : new Response('', { status: 500 }))
        : new Response(OLLAMA_ANSWER)

test('Ollama gets the bytes alone, when its model can see or does not say', async (t) => {
    for (const capabilities of [['completion', 'vision'], undefined]) {
        const { chats } = await ask(t, 'remote', [about('What is it?', PNG)], ollama(capabilities))
        assert.deepEqual(chats[0].at(-1), { role: 'user', content: 'What is it?', images: ['aGk='] })
    }
})

test('a model that cannot see refuses a question about an image, but not the one after', async (t) => {
    const refused = await ask(t, 'remote', [about('What is it?', PNG)], ollama(['completion']))
    assert.match(refused.last.error, /cannot see images/)
    assert.equal(refused.chats.length, 0)

    const history = [about('What is it?', PNG, PNG), answer, { role: 'user', content: 'Thanks' }]
    const { chats } = await ask(t, 'remote', history, ollama(['completion']))
    assert.match(chats[0][1].content, /^What is it\?\n\n\[2 images that came with this message cannot be shown/)
    assert.equal(chats[0][1].images, undefined)
})

const STRATA_ANSWER = 'data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\n\n'
const strata = ({ blind = false, status = 200 } = {}) => (url, body) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'm', meta: { n_ctx: 8192 } }] })
    if (status !== 200) return new Response('', { status })
    return blind && JSON.stringify(body.messages).includes('image_url')
        ? Response.json({ error: { message: 'images need --mmproj' } }, { status: 400 })
        : new Response(STRATA_ANSWER)
}

test('Strata gets images as parts, and earlier ones are left out if it cannot see', async (t) => {
    const question = about('What is it?', PNG)
    const { chats } = await ask(t, 'strata', [question], strata())
    assert.deepEqual(chats[0].at(-1).content, [
        { type: 'text', text: 'What is it?' },
        { type: 'image_url', image_url: { url: PNG } },
    ])

    const refused = await ask(t, 'strata', [question], strata({ blind: true }))
    assert.match(refused.last.error, /cannot see images.*--mmproj/)
    assert.equal(refused.chats.length, 1)

    const later = await ask(t, 'strata', [question, answer, { role: 'user', content: 'Thanks' }], strata({ blind: true }))
    assert.equal(later.last.type, 'response.completed')
    assert.match(later.chats[1][1].content, /An image that came with this message/)

    const large = await ask(t, 'strata', [question], strata({ status: 413 }))
    assert.match(large.last.error, /too large for Strata.*--max-body/)
})

test('the newest images are sent first, and the model hears about the others', async () => {
    const blob = (size) => new Blob(['x'.repeat(size)], { type: 'image/png' })
    const image = (size) => ({ blob: size && blob(size) })
    const messages = [
        { role: 'user', content: 'Old', images: [image(60)], imageTokens: 5 },
        answer,
        { role: 'user', content: 'New', images: [image(50), image(30), image(0)] },
    ]
    const sent = await withImageData(messages, { readBlob: async (i) => i.blob, maxBytes: 100 })

    assert.deepEqual(sent[0], { role: 'user', content: 'Old', imagesLeftOut: 1 })
    assert.deepEqual(sent[1], answer)
    assert.equal(sent[2].images.length, 2)
    assert.equal(sent[2].images[0], `data:image/png;base64,${btoa('x'.repeat(50))}`)
    assert.equal(sent[2].imagesLeftOut, 1)
})

test('images take up room in the context, whatever the words cost', () => {
    const size = { width: 1024, height: 1024 }
    // OpenAI's own example.
    assert.equal(estimateImageTokens([size]), 1229)

    const message = { role: 'user', content: 'Hi', imageTokens: 1229 }
    const cost = (ratio) => selectHistoryForRequest([message], {}, ratio).tokens
    assert.ok(cost(1) > 1229 && cost(4) - cost(1) < 50)
    assert.equal(estimateContextUsage({ draftImageTokens: 1229 }).draftTokens, 1229)
})

// These import through the "@" alias, which only Vite resolves.
let vite

before(async () => {
    vite = await createServer({
        root: fileURLToPath(new URL('..', import.meta.url)),
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'custom',
        logLevel: 'error',
    })
})

after(() => vite.close())

test('a saved question names its images, and so does its export', async () => {
    const tree = await vite.ssrLoadModule('/src/composables/useMessageTree.js')
    const { conversationToMarkdown } = await vite.ssrLoadModule('/src/utils/exportMarkdown.js')
    const image = { id: 'i', name: 'plan [1].png', width: 10, height: 20 }

    tree.resetTree()
    tree.appendNode({ role: 'user', content: 'What is it?', images: [{ ...image, url: 'blob:x', blob: {} }] })
    const saved = tree.serializeTree()

    assert.deepEqual(saved.nodes[0].images, [image])
    assert.equal(
        conversationToMarkdown({ title: 'T', tree: saved }),
        '# T\n\n## You\n\n*[Image: plan \\[1\\].png]*\n\nWhat is it?\n',
    )
})
