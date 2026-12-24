import { fixNestedMarkdownFences } from '@/utils/markdown.js'
import { conversationPathMessages } from '@/utils/messageTree.js'

// An answer that was stopped inside a code block leaves it open, and everything
// after it in the file would become part of that code.
const closeOpenFence = (text) => {
    let open = null

    for (const line of text.split('\n')) {
        const [, fence, rest] = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/) || []
        if (!fence) continue

        if (!open) open = fence
        else if (fence[0] === open[0] && fence.length >= open.length && !rest.trim()) open = null
    }

    return open ? `${text}\n${open}` : text
}

const escapeLabel = (text) => String(text).replace(/([\\[\]])/g, '\\$1')

// By the number the answer uses for it.
const describeSource = ({ idx, url, title, source }) =>
    url
        ? `- [${idx}] [${escapeLabel(title || url)}](<${url.replace(/[<>\s]/g, encodeURIComponent)}>)`
        : `- [${idx}] ${escapeLabel(source)}`

const describeMessage = (msg) => {
    const isUser = msg.role === 'user'
    const model = msg.stats?.model
    const parts = [isUser ? '## You' : `## Assistant${model ? ` (${model})` : ''}`]

    for (const image of msg.images || []) parts.push(`*[Image: ${escapeLabel(image.name)}]*`)

    // The picture itself is not text. A failed one has only its error.
    if (msg.image?.id) parts.push(`*[Image: ${escapeLabel(msg.image.prompt || 'untitled')}]*`)
    else if (msg.content?.trim()) {
        const text = msg.content.trim()
        parts.push(closeOpenFence(isUser ? text : fixNestedMarkdownFences(text)))
    }

    if (msg.errorText) parts.push(`> ${msg.errorText.replace(/\n/g, '\n> ')}`)
    if (msg.citations?.length) {
        parts.push(`**Sources**\n\n${msg.citations.map(describeSource).join('\n')}`)
    }

    return parts.join('\n\n')
}

// The branch that is selected, as the transcript shows it.
export const conversationToMarkdown = (conversation) => {
    const parts = [`# ${conversation.title}`]

    // Local date, as YYYY-MM-DD.
    if (conversation.createdAt) {
        parts.push(`*${new Date(conversation.createdAt).toLocaleDateString('en-CA')}*`)
    }

    return `${[...parts, ...conversationPathMessages(conversation).map(describeMessage)].join('\n\n')}\n`
}
