// Turns the numbers collected for one reply into the rows of its stats popover.

const row = (label, value, muted = false) => ({ label, value, muted })

const count = (n) => (n || 0).toLocaleString()
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`
const perSecond = (tokens, ms) => (tokens / (ms / 1000)).toFixed(1)

// Below this a model was already in memory and the figure is only overhead.
const MIN_LOAD_MS = 500

// How long the reply took, and how fast it was generated.
//
// Local servers time their own work, so their rate leaves out loading, queueing and
// reading the prompt. Elsewhere the rate divides by model time rather than wall
// clock, or tool execution between rounds would count against it. Stats
// without genMs fall back to wall clock.
const speedRows = (stats, elapsedMs) => {
    const { loadMs, promptMs, promptTokens, outputMs } = stats.timing || {}
    const rows = []

    if (loadMs >= MIN_LOAD_MS) rows.push(row('Model load', seconds(loadMs), true))

    if (promptMs) {
        rows.push(row('Reading prompt', seconds(promptMs), true))
        if (promptTokens) rows.push(row('Prompt tokens / sec', perSecond(promptTokens, promptMs)))
    }

    const generatingMs = outputMs || stats.genMs
    if (generatingMs && (outputMs || stats.rounds > 1)) {
        rows.push(row('Generating', seconds(generatingMs), true))
    }

    const rateMs = generatingMs || elapsedMs
    if (rateMs && stats.outputTokens) {
        rows.push(row('Tokens / sec', perSecond(stats.outputTokens, rateMs)))
    }

    return rows
}

// What the server reports for one generated or edited image. OpenAI may leave out
// any of it.
export const createImageStats = ({ model, size, quality, usage }, startTime) => ({
    isImage: true,
    model,
    size,
    quality,
    inputTokens: usage?.input_tokens,
    outputTokens: usage?.output_tokens,
    inputImageTokens: usage?.input_tokens_details?.image_tokens,
    startTime,
    completedAt: Date.now(),
})

const capitalize = (text) => text[0].toUpperCase() + text.slice(1)

const imageRows = ({ size, quality }) => [
    ...(size ? [row('Size', size.replace('x', ' × '))] : []),
    ...(quality ? [row('Quality', capitalize(quality))] : []),
]

// Groups are separated by a rule. Rows that would read as zero are left out
// entirely rather than shown as "0", which says nothing.
export const statsRows = (stats) => {
    if (!stats) return []

    const identity = [row('Model', (stats.model || '\u2014').replace('gpt-', 'GPT-'))]
    if (stats.isImage) identity.push(...imageRows(stats))
    if (stats.rounds > 1) identity.push(row('API rounds', count(stats.rounds), true))

    const tokens = [
        row('Input tokens', count(stats.inputTokens)),
        row('Output tokens', count(stats.outputTokens)),
    ]
    if (stats.inputImageTokens) {
        tokens.push(row('Source image tokens', count(stats.inputImageTokens), true))
    }
    if (stats.cachedTokens) tokens.push(row('Cached tokens', count(stats.cachedTokens), true))
    if (stats.reasoningTokens) {
        tokens.push(row('Reasoning tokens', count(stats.reasoningTokens), true))
    }
    tokens.push(row('Total tokens', count((stats.inputTokens || 0) + (stats.outputTokens || 0))))

    const elapsedMs =
        stats.startTime && stats.completedAt ? stats.completedAt - stats.startTime : null

    const time = []
    if (stats.firstTextMs) time.push(row('Time to first text', seconds(stats.firstTextMs)))
    if (elapsedMs !== null) time.push(row('Time to complete', seconds(elapsedMs)))

    // An image arrives in one piece, so a rate would say nothing.
    if (stats.isImage) {
        return [identity, stats.outputTokens ? tokens : [], time].filter((group) => group.length)
    }

    return [identity, tokens, time, speedRows(stats, elapsedMs)].filter((group) => group.length)
}
