// The file of a backup.
//
// One JSON record per line, compressed with gzip: first what the file is, then images,
// attached files, personas and chats, and at the end how many records there were. It is
// written and read record by record, as the images alone can be larger than the longest
// text a browser can hold.

// Not through "@", which Node does not know when it runs the tests.
import { base64ToBlob, blobToBase64 } from './image.js'

const FORMAT = 'vue-ai-app-backup'
const VERSION = 1

const DAMAGED = 'This backup is damaged or incomplete.'

// --- Writing ---

// `records` is an async iterable of { type, ...data }, where an image has its `blob`.
export const writeBackup = async (records, header) => {
    const { readable, writable } = new CompressionStream('gzip')
    const file = new Response(readable, { headers: { 'Content-Type': 'application/gzip' } }).blob()
    // Handled below, by the error that caused it.
    file.catch(() => {})

    const writer = writable.getWriter()
    const encoder = new TextEncoder()
    const write = (record) => writer.write(encoder.encode(`${JSON.stringify(record)}\n`))

    try {
        let count = 0
        await write({ type: 'backup', format: FORMAT, version: VERSION, ...header })

        for await (const { blob, ...record } of records) {
            await write(blob ? { ...record, mime: blob.type, base64: await blobToBase64(blob) } : record)
            count += 1
        }

        await write({ type: 'end', count })
        await writer.close()
    } catch (err) {
        writer.abort(err).catch(() => {})
        throw err
    }

    return file
}

// --- Checking ---

// A backup may have been changed on its way here, so nothing in it is taken on trust that
// could run a script or keep a chat from opening.

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

// Messages from before branching have numbers.
const isId = (id) =>
    (typeof id === 'string' && id !== '' && id !== '__proto__') || Number.isFinite(id)

// A browser would open anything else as a page of this app.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

const isCitation = (c) =>
    isObject(c) &&
    Number.isFinite(c.idx) &&
    (c.url == null
        ? typeof c.source === 'string' && Number.isFinite(c.similarity)
        : typeof c.url === 'string' && /^https?:\/\//i.test(c.url))

const cleanMessage = (message) => {
    if (!isObject(message) || (message.id != null && !isId(message.id))) return null
    const { citations, images, stats, image, errorText, ...rest } = message

    return {
        ...rest,
        role: message.role === 'assistant' ? 'assistant' : 'user',
        content: typeof message.content === 'string' ? message.content : '',
        ...(Array.isArray(citations) ? { citations: citations.filter(isCitation) } : {}),
        ...(Array.isArray(images)
            ? { images: images.filter((i) => isObject(i) && isId(i.id) && i.width > 0 && i.height > 0) }
            : {}),
        ...(isObject(stats) ? { stats } : {}),
        ...(isObject(image) ? { image } : {}),
        ...(typeof errorText === 'string' ? { errorText } : {}),
    }
}

const cleanTree = (tree) => ({
    ...tree,
    nodes: tree.nodes
        .map(cleanMessage)
        .filter((node) => node && node.id != null)
        .map((node) => ({
            ...node,
            children: Array.isArray(node.children) ? node.children.filter(isId) : [],
        })),
})

const cleanChat = ({ type, tree, messages, ...chat }) => {
    if (typeof chat.id !== 'string' || !isId(chat.id)) return null
    const createdAt = Number.isFinite(chat.createdAt) ? chat.createdAt : Date.now()
    const base = {
        ...chat,
        title: typeof chat.title === 'string' && chat.title ? chat.title : 'Restored chat',
        createdAt,
        updatedAt: Number.isFinite(chat.updatedAt) ? chat.updatedAt : createdAt,
    }

    if (Array.isArray(tree?.nodes)) return { type, ...base, tree: cleanTree(tree) }
    // From before branching, and not used since.
    if (Array.isArray(messages)) {
        return { type, ...base, messages: messages.map(cleanMessage).filter(Boolean) }
    }
    return null
}

const cleanImage = ({ mime, base64, ...image }) => {
    if (!isId(image.id) || !IMAGE_TYPES.includes(mime) || typeof base64 !== 'string') return null
    try {
        return { ...image, blob: base64ToBlob(base64, mime) }
    } catch {
        return null
    }
}

const cleanFile = (file) =>
    [file.conversationId, file.name, file.text].every((v) => typeof v === 'string') ? file : null

const cleanPersona = (persona) =>
    [persona.id, persona.name, persona.prompt].every((v) => typeof v === 'string') &&
    isObject(persona.sampling)
        ? persona
        : null

const CLEAN = { image: cleanImage, file: cleanFile, persona: cleanPersona, chat: cleanChat }

// --- Reading ---

async function* readLines(file) {
    const [first, second] = new Uint8Array(await file.slice(0, 2).arrayBuffer())
    // Some browsers unpack such a file when they download it.
    const isPacked = first === 0x1f && second === 0x8b
    const bytes = isPacked
        ? file.stream().pipeThrough(new DecompressionStream('gzip'))
        : file.stream()
    const reader = bytes.pipeThrough(new TextDecoderStream()).getReader()

    // Pieces rather than one growing text: the line of an image is megabytes long.
    let pieces = []
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break

            const [rest, ...lines] = value.split('\n')
            pieces.push(rest)
            for (const line of lines) {
                yield pieces.join('')
                pieces = [line]
            }
        }
    } finally {
        reader.cancel().catch(() => {})
    }

    const last = pieces.join('')
    if (last) yield last
}

// Yields the header, then every record, an image with its `blob` again. One that cannot
// be used comes as { type: 'unusable' }. Throws if this is no backup, or not all of one.
export async function* readBackup(file) {
    let count = -1
    let isComplete = false

    try {
        for await (const line of readLines(file)) {
            const record = JSON.parse(line)

            if (count === -1) {
                if (record?.format !== FORMAT) throw new Error('This file is not a backup of this app.')
                if (!(record.version <= VERSION)) {
                    throw new Error('This backup was made by a newer version of the app. Update the app first.')
                }
            } else if (record.type === 'end') {
                isComplete = record.count === count
                break
            }

            count += 1
            const clean = CLEAN[record.type]
            if (count === 0) yield record
            else yield (clean && clean(record)) || { type: 'unusable' }
        }
    } catch (err) {
        if (err.message.startsWith('This ')) throw err
        throw new Error(count === -1 ? 'This file is not a backup of this app.' : DAMAGED)
    }

    if (count === -1) throw new Error('This file is not a backup of this app.')
    if (!isComplete) throw new Error(DAMAGED)
}
