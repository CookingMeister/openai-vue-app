// Token estimation and history budgeting
// measureText/estimateTokens are duplicated in server/utils/tokens.js -- see the
// note there for why. The two must stay identical.

// The set matched by \s in a JS regex, so words are the same as those of a
// split(/\s+/).
const isWhitespaceCode = (code) =>
    code === 0x20 || // space -- first because it dominates real text
    (code >= 0x09 && code <= 0x0d) || // tab, LF, VT, FF, CR
    (code >= 0x2000 &&
        (code <= 0x200a ||
            code === 0x2028 ||
            code === 0x2029 ||
            code === 0x202f ||
            code === 0x205f ||
            code === 0x3000 ||
            code === 0xfeff)) ||
    code === 0xa0 ||
    code === 0x1680

// Characters of scripts written without spaces, such as Chinese and Japanese, and
// halves of emoji: about a token each.
const FIRST_WIDE_CODE = 0x2e80

// Longer than nearly every word. What goes past this is a long number, a key or
// the like, where a token covers far fewer characters.
const ORDINARY_WORD = 12

const isDigitCode = (code) => code >= 0x30 && code <= 0x39

const isSymbolCode = (code) =>
    code < 0x80 &&
    !((code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a) || isDigitCode(code))

// Measures text in tenths of a token, in one pass over a window of the string:
// 1.3 tokens per word, and more for what is not made of ordinary words, such as
// the parts of code and addresses between symbols. Counting words alone took a
// page of compact JSON or Chinese for a token or two. The figures were set against
// the Qwen tokenizer: prose comes out up to a fifth high, code and tables up to a
// quarter low.
//
// Whole tenths, so that the measures of two parts add up to exactly that of
// both joined by whitespace. No copies or strings per word: this runs over every
// history message on each keystroke.
export const measureText = (text, end = text.length) => {
    let tenths = 0
    let run = 0
    let previous = 0

    for (let i = 0; i < end; i += 1) {
        const code = text.charCodeAt(i)

        if (isWhitespaceCode(code)) {
            run = 0
        } else if (code >= FIRST_WIDE_CODE) {
            run = 0
            tenths += 10
        } else {
            run += 1

            if (run === 1) {
                tenths += 13
            } else if (isSymbolCode(previous) && code !== previous) {
                // Not for a line of dashes, which is cheap.
                tenths += 12
                run = 2
            } else if (isDigitCode(code)) {
                // Many models read numbers digit by digit.
                tenths += 10
            } else if (run > ORDINARY_WORD) {
                tenths += 6
            }
        }

        previous = code
    }

    return tenths
}

const toTokens = (tenths) => (tenths > 0 ? Math.max(1, Math.round(tenths / 10)) : 0)

export const estimateTokens = (text) => {
    if (!text) return 0
    const str = typeof text === 'string' ? text : String(text)
    return Math.max(1, toTokens(measureText(str)))
}

// Per-message cost including the framing the API adds around each turn.
//
// `ratio` is the running calibration factor: the estimator counts words, and
// how many tokens a word really costs varies by model and by content, so
// actual usage from a completed response is fed back in to correct it.
export const estimateMessageTokensWithOverhead = (message, ratio = 1) => {
    if (!message || typeof message !== 'object') {
        return 0
    }

    // A tool-trace record carries its weight in `toolTrace`, not in `content`
    // -- sizing it by the empty content string would tell the trimmer a round
    // of search results costs nothing and let it sit in the budget for free.
    if (Array.isArray(message.toolTrace) && message.toolTrace.length > 0) {
        let chars = 0

        for (const item of message.toolTrace) {
            chars += (item?.arguments || '').length
            chars += (item?.output || '').length
            chars += (item?.name || '').length
        }

        // Chars/4 rather than estimateTokens(): that one counts words, and JSON
        // is mostly punctuation and quoted keys, so word-counting a tool payload
        // reads far under what it actually costs.
        const raw = Math.ceil(chars / 4) + 6 * message.toolTrace.length
        return Math.round(raw * ratio)
    }

    if (typeof message.content !== 'string') {
        return 0
    }

    const raw = estimateTokens(message.content) + 6
    // The ratio is about words. What an image costs follows from its size.
    return Math.round(raw * ratio) + (message.imageTokens || 0)
}

// Server usage includes the system prompt. Short histories are too sensitive
// to differences between the prompt estimate and the model's tokenizer.
export const nextHistoryRatio = (previous, estimated, actual, systemTokens) => {
    const raw = estimated / previous
    const observed = actual - systemTokens
    if (raw < 256 || !Number.isFinite(observed) || observed <= 0) return previous
    return Math.min(4, Math.max(0.25, previous * 0.7 + (observed / raw) * 0.3))
}

// Headroom left for the reply, tool framing, and estimator error.
export const CONTEXT_SAFETY_MARGIN = 8000

// Never drop the last two exchanges, even if a single message is huge.
export const HISTORY_MIN_MESSAGES = 4

export const getHistoryTokenBudget = ({
    contextWindow = 128000,
    reservedOutput = 0,
    historyTokenCap = 100000,
    systemPromptTokens = 0,
    docTokens = 0,
    ragTokens = 0,
} = {}) => {
    // Doc and RAG context are injected fresh each turn and compete with
    // history for the same input budget. The system prompt is prepended by the
    // server, so it is spent whether or not the client can see it.
    const available =
        Number(contextWindow) -
        Number(reservedOutput) -
        Number(systemPromptTokens) -
        Number(docTokens) -
        Number(ragTokens) -
        Math.min(CONTEXT_SAFETY_MARGIN, Math.ceil(Number(contextWindow) / 10))

    const cap = Number.isFinite(+historyTokenCap) ? +historyTokenCap : 100000

    return Math.max(0, Math.min(cap, Math.floor(available * 0.6)))
}

// How much of the context an attached file may take.
const DOCUMENT_SHARE = 0.7

// What is left for an attached file. With a small context the reply and the
// system prompt take up a lot, so a quarter of the rest is kept for the
// conversation.
//
// History is left out on purpose: the cut then stays the same for a whole chat,
// and the server can reuse what it has already read of the file.
export const getDocumentRoom = ({
    contextWindow,
    reservedOutput = 0,
    systemPromptTokens = 0,
    ratio = 1,
}) => {
    const margin = Math.min(CONTEXT_SAFETY_MARGIN, Math.ceil(contextWindow / 10))
    const free = contextWindow - reservedOutput - systemPromptTokens - margin
    const room = Math.min(contextWindow * DOCUMENT_SHARE, free * 0.75)

    return Math.max(0, Math.floor(room / Math.max(1, ratio)))
}

// Below this a search could not return a useful passage.
export const MIN_RETRIEVAL_TOKENS = 200

// The tool definition, the citation instructions and the wrapping around them.
const RETRIEVAL_OVERHEAD = 1000

// What is left for retrieved passages once everything else in the request is
// counted. Local models often run with a small context, and Ollama silently
// drops whatever does not fit.
export const getRetrievalRoom = ({
    contextWindow,
    reservedOutput = 0,
    systemPromptTokens = 0,
    docTokens = 0,
    historyTokens = 0,
    ratio = 1,
}) => {
    const margin = Math.min(CONTEXT_SAFETY_MARGIN, Math.ceil(contextWindow / 10))
    const spent =
        reservedOutput + systemPromptTokens + docTokens + historyTokens + margin + RETRIEVAL_OVERHEAD

    return Math.max(0, Math.floor((contextWindow - spent) / Math.max(1, ratio)))
}

// Pick the most recent slice of history that fits the token budget. Returns a
// view; the caller's array is left untouched so storage keeps the full
// conversation.
export const selectHistoryForRequest = (history = [], budgetOptions = {}, ratio = 1) => {
    const safe = (history || []).filter(
        (m) =>
            m &&
            typeof m === 'object' &&
            typeof m.role === 'string' &&
            typeof m.content === 'string',
    )

    const systems = safe.filter((m) => m.role === 'system')
    const convo = safe.filter((m) => m.role !== 'system')

    const budget = getHistoryTokenBudget(budgetOptions)

    // The system prompt is always sent, so it spends the budget first.
    let used = systems.reduce(
        (sum, m) => sum + estimateMessageTokensWithOverhead(m, ratio),
        0,
    )

    let startIdx = convo.length

    for (let i = convo.length - 1; i >= 0; i--) {
        const cost = estimateMessageTokensWithOverhead(convo[i], ratio)
        const keptSoFar = convo.length - i

        if (used + cost > budget && keptSoFar > HISTORY_MIN_MESSAGES) break

        used += cost
        startIdx = i
    }

    // Don't lead with an assistant reply, or with the tool round that fed it,
    // when the user prompt they answer has been cut off.
    while (
        startIdx > 0 &&
        startIdx < convo.length - 1 &&
        (convo[startIdx]?.role === 'assistant' || convo[startIdx]?.role === 'tool')
    ) {
        used -= estimateMessageTokensWithOverhead(convo[startIdx], ratio)
        startIdx += 1
    }

    const kept = convo.slice(startIdx)

    return {
        systems,
        convo: kept,
        dropped: convo.length - kept.length,
        tokens: used,
        budget,
    }
}

// --- Chunking ---

// Same result estimateTokens would give for text.slice(0, end), without
// materialising the prefix.
const estimatePrefixTokens = (text, end) =>
    end <= 0 ? 0 : Math.max(1, toTokens(measureText(text, end)))

const splitsPair = (text, at) => /[\uD800-\uDBFF]/.test(text.charAt(at - 1))

// Longest prefix that fits the budget, found by binary search on the estimate.
export const sliceByTokenEstimate = (text, maxTokens) => {
    if (!text) return ''

    let lo = 0
    let hi = text.length
    let ans = 0

    while (lo <= hi) {
        const mid = (lo + hi) >> 1

        if (estimatePrefixTokens(text, mid) <= maxTokens) {
            ans = mid
            lo = mid + 1
        } else {
            hi = mid - 1
        }
    }

    // Not between the two halves of an emoji.
    return text.slice(0, ans > 1 && splitsPair(text, ans) ? ans - 1 : ans)
}

// The same from the other end: the longest tail that fits.
const sliceTailByTokenEstimate = (text, maxTokens) => {
    let lo = 0
    let hi = text.length

    while (lo < hi) {
        const mid = (lo + hi) >> 1

        if (estimateTokens(text.slice(mid)) <= maxTokens) hi = mid
        else lo = mid + 1
    }

    return text.slice(splitsPair(text, lo) ? lo + 1 : lo)
}

// The pass below carries four pieces of mutable state: the finished chunks,
// the parts of the chunk being built, its running token count, and what those
// parts measure. Measures are additive across any whitespace join, but token
// counts are not -- rounding makes estimate(a) + estimate(b) differ from
// estimate(a+b) -- so the measure is tracked and converted only at the end. They
// are held in one object so the paragraph/line/word helpers can share them.
const createChunkState = () => ({ chunks: [], parts: [], tokens: 0, tenths: 0 })

const flushChunk = (state) => {
    if (state.parts.length === 0) return

    state.chunks.push({ text: state.parts.join('\n\n').trim(), tokens: state.tokens })
    state.parts = []
    state.tokens = 0
    state.tenths = 0
}

// Adds a part and re-measures. Joining only introduces whitespace, so the
// running measure converted to tokens is identical to re-tokenizing the whole
// join, without paying for that on every append.
const appendPart = (state, part) => {
    state.parts.push(part)
    state.tenths += measureText(part)
    state.tokens = toTokens(state.tenths)
}

// The words of a line, with any that is over the budget by itself cut up: a
// paragraph of Chinese or a minified file is one enormous "word".
function* wordsWithin(line, max) {
    // Measuring all that is left for every piece would take minutes on a large
    // minified file. This is more than fits of nearly any text.
    const longest = max * 8

    for (const word of line.split(/\s+/)) {
        let rest = word

        while (rest.length > ORDINARY_WORD) {
            const piece = sliceByTokenEstimate(rest.slice(0, longest), max)
            yield piece
            rest = rest.slice(piece.length)
        }

        if (rest) yield rest
    }
}

// Last resort: a single line over the budget, broken into runs of words.
const pushWordChunks = (line, max, chunks) => {
    let buf = []
    let tenths = 0

    const flush = () => {
        if (buf.length) chunks.push({ text: buf.join(' '), tokens: toTokens(tenths) })
        buf = []
        tenths = 0
    }

    for (const word of wordsWithin(line, max)) {
        const size = measureText(word)

        if (toTokens(tenths) + toTokens(size) > max) flush()
        buf.push(word)
        tenths += size
    }

    flush()
}

// A paragraph over the budget: pack its lines, emitting whatever has
// accumulated whenever the next line would overflow.
const addOversizedParagraph = (paragraph, max, state) => {
    // What is open came before it, and has no room for it either.
    flushChunk(state)

    const lines = paragraph
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)

    let buf = []
    let bufTokens = 0

    for (const line of lines) {
        const lineTokens = estimateTokens(line)

        if (bufTokens + lineTokens <= max) {
            buf.push(line)
            bufTokens += lineTokens
            continue
        }

        if (buf.length) {
            appendPart(state, buf.join('\n'))
            flushChunk(state)
        }

        if (lineTokens > max) {
            pushWordChunks(line, max, state.chunks)
        } else {
            state.chunks.push({ text: line, tokens: lineTokens })
        }

        buf = []
        bufTokens = 0
    }

    // Trailing lines stay open so the next paragraph can join them.
    if (buf.length) appendPart(state, buf.join('\n'))
}

// A paragraph within budget: start a new chunk if it would not fit.
//
// This keeps its own token arithmetic -- a running sum plus 2 per separator,
// deliberately a slight overestimate -- rather than the exact join measure
// appendPart uses. Only the measure is shared, so an appendPart call later
// in the same chunk still measures the whole buffer correctly.
const addParagraph = (paragraph, tokens, max, state) => {
    if (state.tokens + tokens + 2 > max) {
        flushChunk(state)
        state.tokens = tokens
    } else {
        state.tokens += tokens + 2
    }

    state.parts.push(paragraph)
    state.tenths += measureText(paragraph)
}

// Prefix each chunk with the tail of the previous one so context carries over
// a boundary that may have split a sentence or a definition.
const applyChunkOverlap = (chunks, overlapTokens) => {
    const takeWords = Math.round(overlapTokens / 1.3) || 30

    return chunks.map((chunk, idx, arr) => {
        if (idx === 0) return { text: chunk.text, tokens: estimateTokens(chunk.text) }

        const prevWords = arr[idx - 1].text.split(/\s+/).filter(Boolean)
        const tail = prevWords.slice(-takeWords).join(' ')
        // A few long words are fine, but one can also be most of a chunk.
        const overlap =
            estimateTokens(tail) > overlapTokens * 1.5
                ? sliceTailByTokenEstimate(tail, overlapTokens)
                : tail
        const text = `${overlap}\n\n${chunk.text}`

        return { text, tokens: estimateTokens(text) }
    })
}

export const chunkTextByTokens = (text, maxTokens = 500, overlap = 64) => {
    if (!text) return []

    const max = typeof maxTokens === 'number' ? maxTokens : 500
    const ov = typeof overlap === 'number' ? overlap : 64

    const paragraphs = text
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean)

    const state = createChunkState()

    for (const paragraph of paragraphs) {
        const tokens = estimateTokens(paragraph)

        if (tokens > max) {
            addOversizedParagraph(paragraph, max, state)
        } else {
            addParagraph(paragraph, tokens, max, state)
        }
    }

    flushChunk(state)

    return ov > 0 && state.chunks.length > 1
        ? applyChunkOverlap(state.chunks, ov)
        : state.chunks
}

// --- Vector similarity ---

// The query's norm is deliberately not hoisted out of the scan: that would be
// arithmetically a third less work per element, but a scan of a few thousand
// 1536-dim vectors is bound by reading ~50MB of doubles, not by the
// multiply-accumulates, so it measures as pure noise.
export const cosineSim = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0

    let dot = 0
    let normA = 0
    let normB = 0

    for (let index = 0; index < a.length; index += 1) {
        const valueA = Number(a[index]) || 0
        const valueB = Number(b[index]) || 0

        dot += valueA * valueB
        normA += valueA * valueA
        normB += valueB * valueB
    }

    if (normA === 0 || normB === 0) return 0

    return dot / Math.sqrt(normA * normB)
}

// --- Context usage estimation ---

// Framing the API adds around each injected context block. Deliberately a flat
// guess: it is small next to the blocks themselves and exists so the widget
// does not read low enough to be reassuring right before a request fails.
const CONTEXT_WRAPPER_TOKENS = 24

// What the next request would actually cost. Reports what will be SENT, not
// everything in storage -- the two diverge once a conversation outgrows the
// history budget.
export const estimateContextUsage = ({
    history = [],
    draftPrompt = '',
    draftImageTokens = 0,
    docTokens = 0,
    ragTokens = 0,
    contextWindow = 128000,
    reservedOutput = 0,
    historyTokenCap = 100000,
    systemPromptTokens = 0,
    ratio = 1,
} = {}) => {
    const selected = selectHistoryForRequest(
        history,
        {
            contextWindow,
            reservedOutput,
            historyTokenCap,
            systemPromptTokens,
            docTokens,
            ragTokens,
        },
        ratio,
    )

    const draft = String(draftPrompt || '').trim()

    const draftTokens =
        draftImageTokens +
        (draft ? estimateMessageTokensWithOverhead({ role: 'user', content: draft }, ratio) : 0)

    let wrapperTokens = 0
    if (docTokens > 0) wrapperTokens += CONTEXT_WRAPPER_TOKENS
    if (ragTokens > 0) wrapperTokens += CONTEXT_WRAPPER_TOKENS

    // The system prompt is prepended by the server, so it is spent whether or
    // not the client can see the text.
    const estimatedInput =
        selected.tokens + systemPromptTokens + draftTokens + docTokens + ragTokens + wrapperTokens

    const plannedTotal = estimatedInput + reservedOutput
    const remaining = Math.max(0, contextWindow - plannedTotal)
    // Of the room there is for the input, as the rest is kept for the answer.
    const room = contextWindow - reservedOutput
    const percent = room > 0 ? Math.min(100, (estimatedInput / room) * 100) : 100

    return {
        contextWindow,
        reservedOutput,
        historyTokens: selected.tokens,
        systemPromptTokens,
        draftTokens,
        docTokens,
        ragTokens,
        wrapperTokens,
        estimatedInput,
        plannedTotal,
        remaining,
        percent,
        historyDropped: selected.dropped,
        historyBudget: selected.budget,
    }
}
