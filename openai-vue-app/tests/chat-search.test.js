import test from 'node:test'
import assert from 'node:assert/strict'

import { groupByDate, markWords, searchChats } from '../src/utils/chatSearch.js'

const now = new Date(2026, 11, 24, 9, 30)
const at = (...date) => new Date(...date).getTime()

test('chats are grouped by calendar days, then by month', () => {
    const times = {
        midnight: at(2026, 11, 24), 'late yesterday': at(2026, 11, 23, 23, 59), 'a week': at(2026, 11, 17),
        'eight days': at(2026, 11, 16, 23), 'a month': at(2026, 10, 24), november: at(2026, 10, 3),
        'also november': at(2026, 10, 2), 'last year': at(2025, 10, 3), unknown: undefined,
    }
    const chats = Object.entries(times).map(([id, updatedAt]) => ({ id, updatedAt }))

    assert.deepEqual(groupByDate(chats, now).map((g) => [g.label, ...g.chats.map((c) => c.id)]), [
        ['Today', 'midnight'],
        ['Yesterday', 'late yesterday'],
        ['Previous 7 days', 'a week'],
        ['Previous 30 days', 'eight days', 'a month'],
        ['November 2026', 'november', 'also november'],
        ['November 2025', 'last year'],
        ['Older', 'unknown'],
    ])
    assert.deepEqual(groupByDate([], now), [])
})

const node = (id, parentId, content, children = []) => ({ id, parentId, content, children, activeChild: children.at(-1), role: 'user' })
const branched = {
    id: '1',
    title: 'Bread',
    tree: { headId: 'new', nodes: [
        node('q', null, 'How much water?', ['old', 'new']),
        node('old', 'q', 'About 70% of the flour. Rye takes more.'),
        node('new', 'q', 'It depends on the flour.'),
    ] },
}

test('a search finds words in any order and case, in titles and on every branch', () => {
    const find = (query) => searchChats([branched, { id: '2', title: 'Old', messages: [{ id: 5, content: 'Flour?' }] }], query)

    assert.deepEqual(find('FLOUR').map((r) => [r.chat.id, r.messageId]), [['1', 'new'], ['2', 5]])
    assert.deepEqual(find('more rye').map((r) => r.messageId), ['old'])
    assert.deepEqual(find('bread'), [{ chat: branched, messageId: null, excerpt: '' }])
    assert.deepEqual(find('water rye'), [], 'words from two messages')
    assert.deepEqual([find('  '), find('zzz')], [[], []])
})

test('what is typed is looked for as it is', () => {
    const chat = (content) => ({ id: content, title: '', messages: [{ id: 1, content }] })
    const chats = ['a.b', 'axb', 'C:\\x', 'f(x)[0]', 'ÉTÉ', '50-60%'].map(chat)
    const find = (query) => searchChats(chats, query).map((r) => r.chat.id)

    assert.deepEqual(find('a.b'), ['a.b'])
    assert.deepEqual(find('c:\\x'), ['C:\\x'])
    assert.deepEqual(find('f(x)[0]'), ['f(x)[0]'])
    assert.deepEqual(find('été'), ['ÉTÉ'])
    assert.deepEqual(find('50-60%'), ['50-60%'])
})

test('a result shows the words where they are, on one line', () => {
    const content = `${'start '.repeat(20)}\n\n**needle** here ${'end '.repeat(60)}`
    const [{ excerpt }] = searchChats([{ id: '1', title: '', messages: [{ id: 1, content }] }], 'needle')

    assert.match(excerpt, /^…start .*needle here end .*end…$/)
    assert.ok(excerpt.length < 130)
    assert.deepEqual(markWords('Chats and chat', 'chat chats'), [
        { text: 'Chats', isMatch: true }, { text: ' and ', isMatch: false }, { text: 'chat', isMatch: true },
    ])
    assert.deepEqual(markWords('<b>', ''), [{ text: '<b>', isMatch: false }])
})
