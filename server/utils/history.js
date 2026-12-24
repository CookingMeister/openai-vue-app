// Only what the app sends itself, never an address: a provider on the user's own network
// would fetch it from there.
const readImages = (images) =>
    (Array.isArray(images) ? images : []).filter(
        (url) => typeof url === 'string' && /^data:image\/(png|jpeg);base64,/.test(url.slice(0, 40)),
    )

const noteLeftOut = (content, count) => {
    if (!Number.isInteger(count) || count < 1) return content

    const what = count === 1 ? 'An image that came' : `${count} images that came`
    return `${content}\n\n[${what} with this message cannot be shown to you.]`
}

// History sanitizer.
//
// History carries two kinds of record. Ordinary messages become
// {role, content}. A tool-trace record (role "tool", empty content, a
// `toolTrace` array) expands back into the raw Responses API items it
// recorded, so a later turn can see what the model already looked up instead
// of paying for the same tool round again.
//
// A function_call_output is only valid next to its own function_call, so a
// whole round is stored as ONE record: the trimmer can drop a round entirely
// but can never split a call away from its result.
//
// This runs server-side as well as client-side. The client sanitizes so it can
// measure what it is about to send; the server sanitizes again because a
// request body is untrusted input and a malformed item makes OpenAI reject the
// whole turn with a 400.
//
// A question can carry images, as data URLs. They stay in `images` here, and each
// provider's own code puts them where that provider wants them.
export const sanitizeHistoryForOpenAI = (messages = []) => {
    const out = []

    for (const m of messages) {
        if (!m || typeof m !== 'object') continue

        if (Array.isArray(m.toolTrace) && m.toolTrace.length > 0) {
            for (const item of m.toolTrace) {
                if (!item?.call_id) continue

                if (item.type === 'function_call') {
                    out.push({
                        type: 'function_call',
                        call_id: item.call_id,
                        name: item.name,
                        arguments: item.arguments,
                    })
                } else if (item.type === 'function_call_output') {
                    out.push({
                        type: 'function_call_output',
                        call_id: item.call_id,
                        output: item.output,
                    })
                }
            }

            continue
        }

        if (typeof m.role !== 'string' || typeof m.content !== 'string') continue

        // A trace record whose items did not survive storage has nothing to say.
        if (m.role === 'tool') continue

        const images = m.role === 'user' ? readImages(m.images) : []

        out.push({
            role: m.role,
            content: noteLeftOut(m.content, m.imagesLeftOut),
            ...(images.length ? { images } : {}),
        })
    }

    return out
}

// For a model that cannot see. It is told, or an earlier question about an image would
// make no sense to it.
export const withoutImages = ({ images, ...message }) =>
    images ? { ...message, content: noteLeftOut(message.content, images.length) } : message

// Whether the question being answered comes with images, rather than an earlier one.
export const asksAboutImages = (messages) =>
    !!messages.findLast((m) => m.role === 'user')?.images

export default sanitizeHistoryForOpenAI
