import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'

// These modules import through the "@" alias, which only Vite resolves.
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

test('link labels render inline markdown without letting HTML through', async () => {
    const { markdownToHtml } = await vite.ssrLoadModule('/src/utils/markdown.js')

    assert.match(markdownToHtml('[`a.js`](https://x.y "T")'), /title="T"[^>]*><code>a\.js<\/code><\/a>/)
    assert.doesNotMatch(markdownToHtml('[<img src=x onerror=y>](https://x.y)'), /<img/)
    assert.match(markdownToHtml('[x](javascript:alert(1))'), /href="#"/)
})

test('a picture in an answer is a link, so nothing is fetched by itself', async () => {
    const { markdownToHtml } = await vite.ssrLoadModule('/src/utils/markdown.js')
    const html = markdownToHtml('![a chart](https://evil.example/x.png?chat=secret) ![](javascript:alert(1))')

    assert.doesNotMatch(html, /<img/i)
    assert.match(html, /<a href="https:\/\/evil\.example[^>]*>a chart<\/a>/)
    assert.doesNotMatch(html, /href="javascript/)
})

test('failed turns and failed images survive a save and reload', async () => {
    const tree = await vite.ssrLoadModule('/src/composables/useMessageTree.js')

    tree.resetTree()
    tree.appendNode({ role: 'user', content: 'Hi' })
    tree.appendNode({ role: 'bot', content: 'Partial', citations: [{ idx: 1, title: 'T', url: 'https://x.y' }], errorText: 'Error: cut', retryWithoutThinking: true, failedModel: 'm' })
    tree.appendNode({ role: 'bot', content: '', errorText: 'Error: no', isImage: true, imageOp: 'generate', imagePrompt: 'cat' })

    const stored = JSON.parse(JSON.stringify(tree.serializeTree()))
    const [, answer, image] = tree.hydrateTree({ tree: stored })
    assert.deepEqual(answer.citations, [{ idx: 1, title: 'T', url: 'https://x.y' }])

    assert.equal(answer.content, 'Partial')
    assert.equal(answer.errorText, 'Error: cut')
    assert.equal(answer.retryWithoutThinking, true)
    assert.equal(answer.failedModel, 'm')
    assert.equal(answer.image, undefined)
    assert.deepEqual(image.image, { id: null, prompt: 'cat', op: 'generate' })
})

test('a chat is exported as it reads on screen, whatever its answers contain', async () => {
    const { conversationToMarkdown } = await vite.ssrLoadModule('/src/utils/exportMarkdown.js')
    const node = (id, parentId, role, fields) => ({ id, parentId, role, content: '', ...fields })
    const nodes = [
        node('q', null, 'user', { content: 'What is *new*?', children: ['old', 'a'], activeChild: 'a' }),
        node('old', 'q', 'assistant', { content: 'Another version', children: [] }),
        node('a', 'q', 'assistant', {
            content: 'See [1].\n\n```js\nstopped here',
            stats: { model: 'qwen' },
            errorText: 'Error: cut',
            citations: [
                { idx: 1, url: 'https://x.y/a_(b)', title: 'A [draft]' },
                { idx: 2, source: 'notes.txt', chunkIndex: 0, similarity: 0.7 },
            ],
            children: ['p'],
        }),
        node('p', 'a', 'assistant', { image: { id: 'i', prompt: 'a red boat' }, children: [] }),
    ]
    const createdAt = new Date(2026, 11, 20, 23, 30).getTime()

    assert.equal(
        conversationToMarkdown({ title: 'News', createdAt, tree: { headId: 'p', nodes } }),
        `# News

*2026-12-20*

## You

What is *new*?

## Assistant (qwen)

See [1].

\`\`\`js
stopped here
\`\`\`

> Error: cut

**Sources**

- [1] [A \\[draft\\]](<https://x.y/a_(b)>)
- [2] notes.txt

## Assistant

*[Image: a red boat]*
`,
    )
    // Chats from before branching.
    const flat = { title: 'Old', messages: [{ role: 'user', content: '````md\n```\n````' }] }
    assert.equal(conversationToMarkdown(flat), '# Old\n\n## You\n\n````md\n```\n````\n')
})

test('a bare line break is the only HTML an answer can use', async () => {
    const { finalizeMarkdown } = await vite.ssrLoadModule('/src/utils/markdown.js')

    const table = finalizeMarkdown('| a |\n|---|\n| `/x`<br>/y<BR />/z |')
    assert.match(table, /<td><code>\/x<\/code><br>\/y<br>\/z<\/td>/)

    for (const tag of ['<br onclick=alert(1)>', '<br/onload=x>', '<b>', '<img src=x onerror=x>', '</br>']) {
        const html = finalizeMarkdown(`one ${tag} two`)
        assert.doesNotMatch(html, /<(br|b|img|\/br)\b/i, tag)
        assert.match(html, /one &lt;/, tag)
    }

    assert.match(finalizeMarkdown('Use `<br>` here'), /<code>&lt;br&gt;<\/code>/)
    assert.match(finalizeMarkdown('```html\n<br>\n```'), /&lt;br&gt;/)
})

test('a table gets a box to scroll in and keeps its alignment', async () => {
    const { finalizeMarkdown } = await vite.ssrLoadModule('/src/utils/markdown.js')
    const html = finalizeMarkdown('Before\n\n| a | `n` |\n|---|---:|\n| <b> | 1 |\n\nAfter')

    assert.match(html, /<div class="table-scroll"><table>[^]*<\/table>\s*<\/div>\s*<p>After/)
    assert.match(html, /<th align="right"><code>n<\/code><\/th>/)
    assert.match(html, /<td>&lt;b&gt;<\/td>/)
})
