import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync, gzipSync } from 'node:zlib'

import { readBackup, writeBackup } from '../src/utils/backupFile.js'

const node = (id, fields) => ({ id, parentId: null, children: [], activeChild: null, role: 'user', content: id, timestamp: 1, ...fields })
const chat = (nodes, fields) => ({ type: 'chat', id: '1', title: 'T', createdAt: 1, updatedAt: 2, tree: { version: 1, headId: 'q', nodes }, ...fields })
const image = (fields) => ({ type: 'image', id: 'i', conversationId: '1', messageId: 'q', prompt: 'a', blob: new Blob([Uint8Array.of(0, 255, 10)], { type: 'image/png' }), ...fields })

async function* each(records) { yield* records }
const write = (...records) => writeBackup(each(records), { createdAt: 5 })
const read = async (file) => {
    const records = []
    for await (const record of readBackup(file)) records.push(record)
    return records
}
const lines = async (file) => gunzipSync(Buffer.from(await file.arrayBuffer())).toString()
const HEADER = '{"type":"backup","format":"vue-ai-app-backup","version":1}'

test('everything a message can hold comes back as it was', async () => {
    const records = [
        { type: 'file', conversationId: '1', name: 'n.txt', text: 'Zürich ☀\nline' },
        { type: 'persona', id: 'p', name: 'P', prompt: 'x', sampling: { temperature: 1 } },
        chat([
            node('q', { children: ['a'], activeChild: 'a', images: [{ id: 'i', name: 'x.png', width: 1, height: 2 }] }),
            node('a', {
                parentId: 'q', role: 'assistant', stats: { model: 'm', timing: { loadMs: null } }, errorText: 'E', interrupted: true,
                citations: [{ idx: 1, url: 'https://x.y', title: 'W' }, { idx: 2, source: 's', chunkIndex: 0, similarity: 0.7 }],
                webSearch: 'used', failedModel: 'm', image: { id: 'i', prompt: 'p', op: 'generate' },
            }),
        ], { personaId: 'p', titleGenerated: true }),
        { type: 'chat', id: '2', title: 'Old', createdAt: 1, updatedAt: 1, messages: [{ id: 7, role: 'user', content: 'Hi' }] },
    ]
    const [header, first, ...rest] = await read(await write(image(), ...records))

    assert.equal(header.createdAt, 5)
    assert.equal(first.blob.type, 'image/png')
    assert.deepEqual([...new Uint8Array(await first.blob.arrayBuffer())], [0, 255, 10])
    assert.deepEqual(rest, records)
})

test('a backup that a browser unpacked can still be read', async () => {
    const text = await lines(await write(image(), chat([node('q')])))
    assert.equal((await read(new Blob([text]))).length, 3)
})

test('a damaged, foreign or newer file is refused', async () => {
    const file = await write(chat([node('q')]), chat([node('q')], { id: '2' }))
    const text = await lines(file)
    const cut = text.trim().split('\n').slice(0, -1).join('\n')

    await assert.rejects(read(file.slice(0, file.size - 20)), /damaged or incomplete/)
    await assert.rejects(read(new Blob([cut])), /damaged or incomplete/)
    await assert.rejects(read(new Blob([text.replace('"count":2', '"count":3')])), /damaged or incomplete/)
    for (const other of ['', 'Hello', '{"a":1}', gzipSync('Hello'), 'null']) {
        await assert.rejects(read(new Blob([other])), /not a backup/)
    }
    await assert.rejects(read(new Blob([HEADER.replace('1}', '2}')])), /newer version/)
})

test('nothing in a backup can run a script or keep a chat from opening', async () => {
    const page = new Blob(['<script>'], { type: 'text/html' })
    const drawing = new Blob(['<svg>'], { type: 'image/svg+xml' })
    const citations = [
        { idx: 1, url: 'javascript:alert(1)', title: 'x' }, { idx: 2, source: 'no score' }, null,
        { idx: 3, url: 'https://ok.example', title: 'ok' },
    ]
    const [, ...records] = await read(await write(
        image({ blob: page }), image({ blob: drawing }),
        chat([node('q', { citations, images: [null, { id: 'i' }], stats: 'x', content: 5 }), null, node('__proto__'), node(null)], { title: {} }),
        chat([], { id: 3 }), chat('x'), { type: 'file', conversationId: '1' }, { type: 'persona', id: 'p' }, { type: 'other' },
    ))

    assert.deepEqual(records.map((r) => r.type), ['unusable', 'unusable', 'chat', ...Array(5).fill('unusable')])
    const [message, ...others] = records[2].tree.nodes
    assert.equal(records[2].title, 'Restored chat')
    assert.equal(others.length, 0)
    assert.deepEqual(message.citations, [citations[3]])
    assert.deepEqual([message.images, message.stats, message.content], [[], undefined, ''])
})

test('an error while collecting leaves no half a backup behind', async () => {
    async function* broken() {
        yield chat([node('q')])
        throw new Error('disk')
    }
    await assert.rejects(writeBackup(broken(), {}), /disk/)
})
