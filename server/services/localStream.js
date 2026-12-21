import { randomUUID } from 'node:crypto'

// Streams an answer from a server on the user's own network to the browser. What
// the servers have in common is here; each one's own format is in its own file.

// A server may send nothing at all, headers included, until the first token
// exists. Loading a model, waiting behind another request and reading a long
// prompt all happen inside that silence, so it is allowed far more time than a gap
// between tokens. Kept just under the 300 s at which Node's fetch gives up by
// itself, so the user sees this explanation rather than a bare network error.
export const FIRST_DATA_TIMEOUT_MS = 285000
const IDLE_TIMEOUT_MS = 120000
const TOTAL_TIMEOUT_MS = 900000

const DONE_REASONS = ['length', 'stop', 'load', 'unload']

// Marks messages written here, which are safe to show to the user as they are.
export class ProviderError extends Error {}

export const newCallId = () => `call_${randomUUID()}`

// Yields each line of a response, whatever the network chunking.
export async function* readLines(body) {
    let buffer = ''

    for await (const text of body.pipeThrough(new TextDecoderStream())) {
        const lines = (buffer + text).split('\n')
        buffer = lines.pop()
        yield* lines
    }

    if (buffer) yield buffer
}

// The calls in the shape the client reads for OpenAI, and the message they came
// in, which the client sends back along with the results.
const toolRound = ({ text, thinking, toolCalls }) => ({
    output: toolCalls.map(({ name, args, message }) => ({
        type: 'function_call',
        call_id: message.id,
        name,
        arguments: args,
    })),
    toolMessage: {
        role: 'assistant',
        content: text,
        ...(thinking ? { thinking } : {}),
        tool_calls: toolCalls.map(({ message }) => message),
    },
})

// Why a generation ended without any answer text, in terms the user can act on.
const describeEmptyAnswer = (label, { reason, outputTokens, limit, sawThinking }) => {
    const known = DONE_REASONS.includes(reason) ? reason : 'unknown'
    const count = Number.isInteger(outputTokens) ? outputTokens : 'unknown'

    const summary = sawThinking
        ? `${label} returned thinking but no answer.`
        : `${label} returned no answer text.`
    const hint =
        known === 'length'
            ? ' Generation hit a length limit. Check Max output in Connections.'
            : ''

    return `${summary} Stop reason: ${known}. Generated tokens: ${count}. Requested output limit: ${limit ?? 'server default'}.${hint}`
}

// Sends the same events the existing Vue stream consumes.
//
// `open(signal)` asks the server. `readParts(body)` yields what it answers, each
// part with any of: `thinking`, `text`, `toolCalls` ({ name, args, message }),
// `error`, and at the end `done` ({ reason, usage, timing }). An empty part only
// shows that the server is still there.
export const streamAnswer = async (
    res,
    { label, logName, model, outputLimit, think, useTools, open, readParts },
) => {
    const started = Date.now()
    const abort = new AbortController()
    const total = AbortSignal.timeout(TOTAL_TIMEOUT_MS)

    const cancel = () => abort.abort()
    res.once('close', cancel)

    let stalledAfter = 0
    const startStallTimer = (ms) =>
        setTimeout(() => {
            stalledAfter = ms
            cancel()
        }, ms)
    let stallTimer = startStallTimer(FIRST_DATA_TIMEOUT_MS)

    const emit = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`)

    let stage = ''
    const progress = (next) => {
        if (stage === next) return

        stage = next
        console.info(`[${logName}] ${stage} (${Date.now() - started}ms)`)
        emit({ type: 'provider.status', stage })
    }

    try {
        res.set({
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        })
        progress('waiting')

        const response = await open(AbortSignal.any([abort.signal, total]))

        clearTimeout(stallTimer)
        stallTimer = startStallTimer(IDLE_TIMEOUT_MS)
        progress('connected')

        let hasText = false
        let text = ''
        let thinking = ''
        const toolCalls = []

        for await (const part of readParts(response.body)) {
            stallTimer.refresh()

            if (part.error) throw new ProviderError(part.error)

            if (part.thinking) {
                thinking += part.thinking
                if (!hasText) progress('thinking')
            }

            if (part.text) {
                if (!hasText && part.text.trim()) {
                    progress('streaming')
                    hasText = true
                }
                text += part.text
                emit({ type: 'response.output_text.delta', delta: part.text })
            }

            toolCalls.push(...(part.toolCalls || []))

            if (!part.done) continue

            const { reason, usage, timing } = part.done

            // A cut-off round may be missing calls, so it runs none.
            const runsTools = useTools && toolCalls.length > 0 && reason !== 'length'

            console.info(
                `[${logName}] finished: ${reason}, ${toolCalls.length} tool calls (${Date.now() - started}ms)`,
            )

            if (hasText || runsTools) {
                emit({
                    type: 'response.completed',
                    response: {
                        model,
                        truncated: reason === 'length',
                        outputLimit,
                        usage,
                        timing,
                        ...(runsTools ? toolRound({ text, thinking, toolCalls }) : {}),
                        // Calls to tools that were not offered.
                        ...(!useTools && toolCalls.length ? { ignoredCalls: true } : {}),
                    },
                })
            } else {
                const error = describeEmptyAnswer(label, {
                    reason,
                    outputTokens: usage.output_tokens,
                    limit: outputLimit,
                    sawThinking: !!thinking,
                })
                console.warn(`[${logName}] ${error}`)
                emit({
                    type: 'provider.error',
                    error,
                    retryWithoutThinking: think !== false,
                    response: { model, usage, timing },
                })
            }

            res.end()
            return
        }

        throw new ProviderError(`${label} closed the stream before generation completed.`)
    } catch (err) {
        if (res.destroyed) return

        let error = `Could not read the ${label} response. Check the server connection and logs.`
        if (err instanceof ProviderError) error = err.message
        if (total.aborted) error = `${label} exceeded the 15-minute generation limit.`
        if (stalledAfter) {
            error = `No ${label} data for ${stalledAfter / 1000} seconds (stage: ${stage}). Check the server queue and logs.`
        }

        console.warn(`[${logName}] ${stage}: ${error}`)
        // The SSE body has already started, so the failure travels as an event.
        emit({ type: 'provider.error', error })
        res.end()
    } finally {
        clearTimeout(stallTimer)
        res.off('close', cancel)
        cancel()
    }
}
