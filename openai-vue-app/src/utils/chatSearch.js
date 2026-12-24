// Finding chats: by when they were last used, and by what was said in them.

// Not through "@", which Node does not know when it runs the tests.
import { conversationPathMessages, conversationTree } from './messageTree.js'

// --- By date ---

const monthName = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' })

const startOfDay = (now, daysAgo) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime()

// `chats` has the most recent one first. Resolves to [{ label, chats }] in the same order.
export const groupByDate = (chats, now = new Date()) => {
    const periods = [
        ['Today', startOfDay(now, 0)],
        ['Yesterday', startOfDay(now, 1)],
        ['Previous 7 days', startOfDay(now, 7)],
        ['Previous 30 days', startOfDay(now, 30)],
    ]
    const labelFor = (time) =>
        periods.find(([, start]) => time >= start)?.[0] ??
        (time ? monthName.format(time) : 'Older')

    const groups = []
    for (const chat of chats) {
        const label = labelFor(chat.updatedAt || 0)
        if (groups.at(-1)?.label !== label) groups.push({ label, chats: [] })
        groups.at(-1).chats.push(chat)
    }
    return groups
}

// --- By words ---

const splitWords = (query) => [...new Set(query.trim().split(/\s+/).filter(Boolean))]

// Finds the words whatever their case, without making a lower-case copy of every message.
const toPattern = (word, flags) =>
    new RegExp(word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), flags)

const BEFORE = 30
const AFTER = 90

// A piece of the text around a place in it, on one line. It starts and ends with whole
// words where there are any.
const excerpt = (text, at) => {
    let start = Math.max(0, at - BEFORE)
    let end = Math.min(text.length, at + AFTER)

    if (start > 0) {
        const space = text.slice(start, at).search(/\s/)
        start = space === -1 ? at : start + space
    }
    if (end < text.length) {
        const cut = text.slice(at, end).search(/\s\S*$/)
        if (cut > 0) end = at + cut
    }

    const piece = text
        .slice(start, end)
        // Marks for bold text and headings, which the chat does not show either.
        .replace(/\*\*|^#{1,6}\s+/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
    return `${start > 0 ? '…' : ''}${piece}${end < text.length ? '…' : ''}`
}

// The chats that have all the words in their title or in one of their messages, on any
// branch. Each comes with that message and a piece of it, unless only the title matches.
export const searchChats = (chats, query) => {
    const patterns = splitWords(query).map((word) => toPattern(word, 'iu'))
    if (!patterns.length) return []

    const matches = (text) => typeof text === 'string' && patterns.every((p) => p.test(text))
    const results = []

    for (const chat of chats) {
        const found = conversationTree(chat).nodes.filter((m) => matches(m.content))

        if (!found.length) {
            if (matches(chat.title)) results.push({ chat, messageId: null, excerpt: '' })
            continue
        }

        // Rather one on the branch that is shown than one that has to be switched to.
        const shown = new Set(conversationPathMessages(chat).map((m) => String(m.id)))
        const message = found.find((m) => shown.has(String(m.id))) ?? found[0]
        const at = Math.min(...patterns.map((p) => message.content.search(p)))

        results.push({ chat, messageId: message.id, excerpt: excerpt(message.content, at) })
    }

    return results
}

// Cuts a text into [{ text, isMatch }], to mark the words in it.
export const markWords = (text, query) => {
    const words = splitWords(query)
    if (!words.length) return [{ text, isMatch: false }]

    // The longest first, or "chat" would win over "chats".
    const either = words
        .sort((a, b) => b.length - a.length)
        .map((word) => toPattern(word, 'iu').source)
        .join('|')

    // Every second part is what matched.
    return text
        .split(new RegExp(`(${either})`, 'iu'))
        .map((part, i) => ({ text: part, isMatch: i % 2 === 1 }))
        .filter((part) => part.text)
}
