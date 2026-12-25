// Going on with an answer that was cut off.
//
// A model cannot simply write on: it answers a new message, and tends to start with a
// remark, a repeated line or a new code block. So it is asked to repeat the last words
// first, and what follows them is what belongs after the cut.

const TAIL_CHARS = 60

// How far into the new text the repeated words are looked for.
const SEARCH_CHARS = 400

// Fewer could be anywhere.
const MIN_REPEATED = 12

// The last words, from the start of a word. Not the space after them, which models drop.
// Within the last line if that says enough, as models repeat a line more reliably.
const tailOf = (text) => {
    const end = text.trimEnd()
    const lastLine = end.slice(end.lastIndexOf('\n') + 1).trimStart()
    if (lastLine.length >= 20 && lastLine.length <= TAIL_CHARS) return lastLine

    const piece = end.slice(-TAIL_CHARS)
    if (piece.length === end.length) return piece

    const space = piece.search(/\s/)
    // A long line without spaces, such as a key, is cut anywhere.
    return space === -1 || space > TAIL_CHARS / 2 ? piece : piece.slice(space + 1)
}

export const continuePrompt = (text) =>
    `Your last answer was cut off. Write the rest of it.

Start by repeating exactly these last words of it, then go on from there without a break:
${tailOf(text)}

Do not repeat anything else, add a remark, or start over. If it was cut off inside a code block, go on with the code and do not open a new block.`

const isInsideFence = (text) => {
    let open = null
    for (const line of text.split('\n')) {
        const [, fence, rest] = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/) || []
        if (!fence) continue
        if (!open) open = fence
        else if (fence[0] === open[0] && fence.length >= open.length && !rest.trim()) open = null
    }
    return !!open
}

// Models leave out the line break at the cut as well. Without it, code would end up on
// the line before, or inside a comment there. Indented code starts a line of its own.
const breakLine = (text, rest) =>
    isInsideFence(text) && /[^\s]$/.test(text) && /^(\t| {2,})\S/.test(rest) ? `\n${rest}` : rest

// For a model that did not repeat the words.
const guessJoin = (text, more) => {
    const inFence = isInsideFence(text)
    const rest = inFence ? more.replace(/^\s*(`{3,}|~{3,})[^\n]*\n/, '') : more
    // A limit mostly falls between words, and models leave out the space at the start.
    const needsSpace = !inFence && /[\p{L}\p{N},;:.!?]$/u.test(text) && /^[\p{L}\p{N}]/u.test(rest)

    // The end of a statement is mostly the end of its line.
    const needsLine = inFence && /[;{}]$/.test(text) && /^\S/.test(rest)
    return text + (needsSpace ? ' ' : needsLine ? '\n' : '') + breakLine(text, rest)
}

// Where in the new text the repeated words end, or -1. A model may repeat only some of
// them, so the longest part that ends where the old text does counts as well.
const findJoin = (tail, start) => {
    for (let length = tail.length; length > 0; length -= 1) {
        const part = tail.slice(-length)
        if (length < tail.length && part.trim().length < MIN_REPEATED) break

        const at = start.indexOf(part)
        if (at !== -1) return at + length
    }
    return -1
}

// The whole answer. While `more` is still arriving, the old text stands alone until it is
// clear where the new text starts.
export const joinAnswer = (text, more, { isDone = true } = {}) => {
    const tail = tailOf(text)
    const start = more.slice(0, SEARCH_CHARS + tail.length)
    // All of them could still come, so a part of them does not count yet.
    if (!more.trim() || (!isDone && more.length < start.length + 1 && !start.includes(tail))) return text

    const joinAt = findJoin(tail, start)
    if (joinAt === -1) return guessJoin(text, more)

    // The space at the cut can be on both sides.
    const space = text.slice(text.trimEnd().length)
    const rest = more.slice(joinAt)
    if (rest.startsWith(space)) return text + breakLine(text, rest.slice(space.length))
    return space.startsWith(rest) ? text : text + rest.trimStart()
}
