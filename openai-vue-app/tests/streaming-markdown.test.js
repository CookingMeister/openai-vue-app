import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

let vite

before(async () => {
    globalThis.document = new JSDOM('').window.document
    vite = await createServer({
        root: fileURLToPath(new URL('..', import.meta.url)),
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'custom',
        logLevel: 'error',
    })
})

after(async () => {
    delete globalThis.document
    await vite.close()
})

test('code blocks can be framed while the answer around them is still arriving', async () => {
    const { renderStreamingMarkdown } = await vite.ssrLoadModule('/src/utils/streamingMarkdown.js')
    const { markdownToHtml } = await vite.ssrLoadModule('/src/utils/markdown.js')
    const text = 'Intro\n\n```js\nconst a = 1\nconst b = 2\n```\n\nBetween\n\n```py\nprint(1)\n```\n\nEnd'
    const el = document.createElement('div')

    for (let end = 1; end <= text.length; end++) {
        const growing = renderStreamingMarkdown(el, text.slice(0, end))

        for (const pre of el.querySelectorAll('pre:not([data-framed])')) {
            pre.dataset.framed = '1'
            const frame = document.createElement('section')
            pre.replaceWith(frame)
            frame.append(pre)
            // As highlighting does, which only finished blocks survive.
            if (!growing.some((node) => node.contains(pre))) {
                pre.firstChild.innerHTML = `<b>${pre.firstChild.innerHTML}</b>`
            }
        }
    }

    const plain = document.createElement('div')
    plain.innerHTML = markdownToHtml(text)
    assert.equal(el.querySelectorAll('section > pre').length, 2)
    assert.equal(el.querySelectorAll('pre b').length, 2)
    const words = (node) => node.textContent.replace(/\s+/g, ' ').trim()
    assert.equal(words(el), words(plain))
})
