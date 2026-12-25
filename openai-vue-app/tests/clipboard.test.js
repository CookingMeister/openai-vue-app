import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { alignedTable, messageCopyText, writeClipboard } from '../src/utils/clipboard.js'

test('copy uses the displayed error without adding it to chat content', async t => {
    const msg = { content: '', errorText: 'Error: No answer', html: '<span>Error: No answer</span>' }
    const writes = []
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async text => writes.push(text),
    } })
    t.after(() => {
        if (original) Object.defineProperty(navigator, 'clipboard', original)
        else delete navigator.clipboard
    })
    await writeClipboard(messageCopyText(msg))
    await writeClipboard(messageCopyText({ content: '**Answer**' }))
    assert.deepEqual(writes, ['Error: No answer', '**Answer**'])
    assert.equal(msg.content, '')
    assert.equal(messageCopyText({ content: 'Partial', errorText: 'Error: cut' }), 'Partial\n\nError: cut')
})

test('the columns of a table copied as text line up', () => {
    const rows = [['Name', 'Price', 'OK'], ['Bolt', '1.50', '✅'], ['a|b', '1,400.00', 'no']]
    assert.equal(alignedTable(rows, [null, 'right', 'center']), [
        '| Name |    Price | OK  |',
        '| ---- | -------: | :-: |',
        '| Bolt |     1.50 | ✅  |',
        '| a\\|b | 1,400.00 | no  |',
    ].join('\n'))
})

test('fallback selects the exact text, restores focus and reports clipboard denial', async t => {
    const { window } = new JSDOM('<button>Copy</button>')
    globalThis.document = window.document
    t.after(() => { window.close(); delete globalThis.document })
    const button = document.querySelector('button')
    button.focus()
    document.execCommand = command => {
        assert.equal(command, 'copy')
        const field = document.activeElement
        assert.equal(field.value.slice(field.selectionStart, field.selectionEnd), 'one\ntwo')
        return true
    }
    await writeClipboard('one\ntwo')
    assert.equal(document.activeElement, button)
    document.execCommand = () => false
    await assert.rejects(writeClipboard('again'), /blocked/)
    assert.equal(document.querySelector('textarea'), null)
})
