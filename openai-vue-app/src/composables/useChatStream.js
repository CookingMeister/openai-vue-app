import { ref } from 'vue'

// Responses API streaming client. Requests go to /api/chat, which proxies to
// the Responses API server-side. The SSE frames are passed through untouched,
// so the event names below are OpenAI's, not ours.

const isAbortLike = (err) =>
    !!err && (err.name === 'AbortError' || /aborted/i.test(String(err.message || '')))

// Failures that arrive inside a stream that began with a 200: provider.error is
// our own proxy's, the rest are OpenAI's. Running out of output tokens is not
// among them -- that leaves a usable answer, flagged as truncated.
const throwIfFailed = (event, state) => {
    if (event.type === 'provider.error') {
        const error = new Error(event.error)
        error.retryWithoutThinking = event.retryWithoutThinking === true
        error.stats = state.stats.rounds ? state.stats : null
        throw error
    }

    if (event.type === 'error') {
        throw new Error(event.message || event.error?.message || 'The model reported an error.')
    }

    if (event.type === 'response.failed') {
        throw new Error(event.response?.error?.message || 'The model failed to answer.')
    }

    if (event.type === 'response.incomplete') {
        const reason = event.response?.incomplete_details?.reason
        if (reason !== 'max_output_tokens') {
            throw new Error(`The answer was cut short (${reason || 'unknown reason'}).`)
        }
    }
}

// A tool result can prompt another tool call. Cap the chain so a model that keeps
// asking cannot spin here indefinitely.
const MAX_TOOL_ROUNDS = 8

// After that the model keeps its tools for this many rounds, but every call is
// refused. A server only recognises calls to tools it was given: without them, a
// model that still wants to search writes the call into its answer.
const MAX_REFUSED_ROUNDS = 2

const SEARCHING_IS_OVER =
    'No searches are left for this question. Do not call any more tools. Finish everything the user asked for now, with what you already have, and say what you could not check.'

// What such a call looks like, in the formats of common local models.
const WRITTEN_CALL = /<tool_call>|<\|tool_call|<function=|\[TOOL_CALLS\]/

export const createEmptyStats = () => ({
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    reasoningTokens: 0,
    rounds: 0,
    genMs: 0,
    model: '',
    firstRoundInput: 0,
    firstTextMs: 0,
    timing: null,
    startTime: 0,
    completedAt: 0,
})

const sum = (a, b) => (a == null || b == null ? null : a + b)

// Totals over a tool loop. A figure missing from any round leaves the total
// unknown, except loading, which normally happens only once.
const addTimings = (total, round) => {
    if (!total || !round) return round ?? total

    return {
        loadMs: (total.loadMs ?? 0) + (round.loadMs ?? 0),
        promptMs: sum(total.promptMs, round.promptMs),
        promptTokens: sum(total.promptTokens, round.promptTokens),
        outputMs: sum(total.outputMs, round.outputMs),
    }
}

// Adds one round's usage to the running totals. A tool loop bills every round
// separately, so these add up rather than overwrite.
const recordRound = (response, state) => {
    const usage = response?.usage
    const stats = state.stats

    if (usage) {
        // The prompt estimator only ever sizes the first request, so keep that
        // round's input separate for calibration.
        if (!stats.rounds) stats.firstRoundInput = usage.input_tokens ?? 0

        stats.inputTokens += usage.input_tokens ?? 0
        stats.outputTokens += usage.output_tokens ?? 0
        stats.cachedTokens += usage.input_tokens_details?.cached_tokens ?? 0
        stats.reasoningTokens += usage.output_tokens_details?.reasoning_tokens ?? 0
        stats.rounds += 1
    }

    // Model time for this round. Not measured from the first token: reasoning
    // tokens are billed as output but are produced before any delta arrives, so
    // skipping that window would divide reasoning-inclusive output by
    // non-reasoning time.
    if (state.roundStartedAt) {
        stats.genMs += Date.now() - state.roundStartedAt
        state.roundStartedAt = Date.now()
    }

    // The server's own measurements.
    stats.timing = addTimings(stats.timing, response?.timing ?? null)
    stats.model = response?.model ?? stats.model
    stats.completedAt = Date.now()
}

export const useChatStream = () => {
    const isStreaming = ref(false)
    const stopping = ref(false)

    let controller = null
    let reader = null

    const stop = async () => {
        if (stopping.value || !isStreaming.value) return
        stopping.value = true

        if (controller) {
            try {
                controller.abort()
            } catch {
                /* already aborted */
            }
        }

        if (reader) {
            try {
                await reader.cancel()
            } catch {
                /* reader already closed */
            }
        }

        stopping.value = false
    }

    // Handles one SSE frame. `state` accumulates text and stats across the
    // whole response; a tool loop can stream several response.completed events
    // and each round is billed separately, so stats add rather than overwrite.
    const handleChunk = (chunk, state, onDelta) => {
        for (const line of chunk.split('\n')) {
            if (!line.startsWith('data: ')) continue

            const jsonStr = line.slice(6).trim()
            if (!jsonStr || jsonStr === '[DONE]') continue

            let parsed
            try {
                parsed = JSON.parse(jsonStr)
            } catch {
                // A frame can be split across reads; the next pass sees it whole.
                continue
            }

            if (parsed.type === 'provider.status') {
                state.onProviderStatus?.(parsed.stage)
                continue
            }

            // A failure can still carry what the attempt used.
            if (parsed.type === 'provider.error' && parsed.response) {
                recordRound(parsed.response, state)
            }

            throwIfFailed(parsed, state)

            if (parsed.type === 'response.output_text.delta' && parsed.delta) {
                state.text += parsed.delta
                if (!state.stats.firstTextMs && state.text.trim()) {
                    state.stats.firstTextMs = Date.now() - state.stats.startTime
                }
                onDelta?.(state.text, parsed.delta)
                continue
            }

            if (parsed.type === 'response.completed' || parsed.type === 'response.incomplete') {
                const stats = state.stats

                state.completed = true

                if (parsed.type === 'response.incomplete' || parsed.response?.truncated === true) {
                    stats.truncated = true
                    stats.outputLimit =
                        parsed.response.outputLimit ?? parsed.response.max_output_tokens ?? null
                }

                recordRound(parsed.response, state)
                state.responseId = parsed.response?.id || null
                state.toolMessage = parsed.response?.toolMessage || null
                state.ignoredCalls = parsed.response?.ignoredCalls === true
                state.webSearches += (parsed.response?.output || []).filter(
                    (item) => item?.type === 'web_search_call',
                ).length

                // A tool round ends with the calls the model wants run. They
                // are executed by the caller (the document index lives in this
                // browser) and their output is sent back on the next round.
                // A cut-off round may hold a half-written call, so it runs none.
                state.functionCalls = stats.truncated
                    ? []
                    : (parsed.response?.output || []).filter(
                          (item) => item?.type === 'function_call',
                      )
            }
        }
    }

    // Resolves with the accumulated text and stats. An abort is not an error:
    // whatever streamed before the stop is kept and returned with
    // `aborted: true`, so a partial reply stays on screen.
    const send = async ({
        input,
        modelKey,
        provider = 'openai',
        ollamaBudget,
        think,
        reasoning = null,
        // Of the persona. Left out, the server uses its default persona and the model
        // its own sampling.
        systemPrompt,
        sampling,
        useWebSearch = false,
        enableDocumentSearch = false,
        docContext = '',
        docName = '',
        ragContext = '',
        documentSources = [],
        embeddingProvider,
        conversationId = null,
        metadata = null,
        onDelta = null,
        onToolCall = null,
        onProviderStatus = null,
        // Gets the model's own message of each tool round, which is sent back
        // with the results. Returning false ends the searching.
        onToolRound = null,
        // For a stop that came before there was anything to stop here.
        signal = null,
    }) => {
        const state = {
            text: '',
            responseId: null,
            completed: false,
            onProviderStatus,
            functionCalls: [],
            webSearches: 0,
            toolMessage: null,
            ignoredCalls: false,
            roundStartedAt: Date.now(),
            stats: createEmptyStats(),
        }

        state.stats.startTime = Date.now()

        controller = new AbortController()
        isStreaming.value = true

        // OpenAI keeps the conversation: each round after the first continues the
        // previous response and carries only the tool output. Local servers keep
        // nothing, so there the whole request is repeated with `toolMessages`,
        // every tool round so far, added to it.
        let roundInput = input
        let previousResponseId = null
        const toolMessages = []
        let toolRounds = 0
        let refusedRounds = 0
        let outOfRoom = false

        try {
            signal?.throwIfAborted()

            for (;;) {
                state.functionCalls = []
                state.completed = false

                // The last resort: without its tools the model has to answer from
                // what it has already found. Refusals take room as well, so there
                // are none once that has run out.
                const mustAnswer = outOfRoom || refusedRounds >= MAX_REFUSED_ROUNDS
                const roundStart = state.text.length

                const res = await fetch('/api/chat', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        input: roundInput,
                        modelKey,
                        provider,
                        ollamaBudget,
                        think,
                        reasoning,
                        systemPrompt,
                        sampling,
                        useWebSearch: useWebSearch && !mustAnswer,
                        enableDocumentSearch: enableDocumentSearch && !mustAnswer,
                        toolMessages: toolMessages.length ? toolMessages : undefined,
                        // Only on the first round: a continuation carries just the
                        // tool output, and the model already holds the context.
                        docContext: previousResponseId ? '' : docContext,
                        docName: previousResponseId ? '' : docName,
                        ragContext: previousResponseId ? '' : ragContext,
                        documentSources: previousResponseId ? [] : documentSources,
                        embeddingProvider,
                        conversationId,
                        metadata,
                        previousResponseId,
                    }),
                    signal: controller.signal,
                })

                if (!res.ok) {
                    // The proxy reports upstream failures as JSON before any SSE
                    // body has started, so this is still readable as JSON.
                    let message = `Request failed (${res.status})`
                    try {
                        const body = await res.json()
                        message = body?.error || message
                    } catch {
                        /* non-JSON error body */
                    }
                    throw new Error(message)
                }

                if (!res.body) throw new Error('Streaming is not supported by this browser')

                reader = res.body.getReader()
                const decoder = new TextDecoder()
                let buffer = ''

                for (;;) {
                    const { done, value } = await reader.read()
                    if (done) break

                    buffer += decoder.decode(value, { stream: true })

                    // Frames are separated by a blank line. Keep the trailing
                    // partial in the buffer so a split JSON payload is never parsed
                    // half-formed.
                    const frames = buffer.split('\n\n')
                    buffer = frames.pop() ?? ''

                    for (const frame of frames) {
                        handleChunk(frame, state, onDelta)
                    }
                }

                controller.signal.throwIfAborted()
                if (buffer.trim()) handleChunk(buffer, state, onDelta)

                // Without its closing event the text is only as much as got
                // through, and must not pass for a finished answer.
                if (!state.completed) {
                    throw new Error('The connection closed before the answer was finished.')
                }

                const calls = state.functionCalls

                // No tool call means the model is done talking, except on the last
                // round, where it may have wanted one.
                if (!calls.length || !onToolCall || mustAnswer) {
                    if (
                        mustAnswer &&
                        (calls.length ||
                            state.ignoredCalls ||
                            WRITTEN_CALL.test(state.text.slice(roundStart)))
                    ) {
                        state.stats.unfinished = true
                    }

                    return {
                        text: state.text,
                        stats: state.stats,
                        responseId: state.responseId,
                        webSearches: state.webSearches,
                        toolRounds,
                        aborted: false,
                    }
                }

                const isRefused = toolRounds >= MAX_TOOL_ROUNDS
                if (isRefused) refusedRounds += 1
                else toolRounds += 1

                if (state.toolMessage && onToolRound?.(state.toolMessage) === false) {
                    outOfRoom = true
                }
                const isLastSearch = outOfRoom || toolRounds >= MAX_TOOL_ROUNDS

                // Every call is answered, including ones that throw: a
                // function_call without its output is a malformed round and the
                // API rejects the whole continuation.
                const outputs = []

                for (const call of calls) {
                    let output

                    try {
                        if (isRefused) throw new Error(SEARCHING_IS_OVER)
                        const args = call.arguments ? JSON.parse(call.arguments) : {}
                        output = await onToolCall(call.name, args, controller.signal)
                    } catch (err) {
                        output = { ok: false, error: err.message || 'Tool call failed' }
                    }

                    // Said along with the last results, so that the model can plan for it.
                    if (isLastSearch && !isRefused && call === calls.at(-1)) {
                        output = { ...output, notice: SEARCHING_IS_OVER }
                    }

                    outputs.push({
                        type: 'function_call_output',
                        call_id: call.call_id,
                        output: JSON.stringify(output ?? null),
                    })
                }

                if (state.toolMessage) {
                    toolMessages.push(
                        state.toolMessage,
                        ...outputs.map(({ call_id: id, output }, i) => ({
                            role: 'tool',
                            tool_name: calls[i].name,
                            tool_call_id: id,
                            content: output,
                        })),
                    )
                } else {
                    previousResponseId = state.responseId
                    roundInput = outputs
                }

                // Text before a call ("Let me check...") is its own paragraph.
                if (state.text.trim()) state.text = `${state.text.trimEnd()}\n\n`
                state.roundStartedAt = Date.now()
            }
        } catch (err) {
            if (isAbortLike(err)) {
                return {
                    text: state.text,
                    stats: state.stats,
                    responseId: state.responseId,
                    webSearches: state.webSearches,
                    toolRounds,
                    aborted: true,
                }
            }
            throw err
        } finally {
            isStreaming.value = false
            controller = null
            reader = null
        }
    }

    return { isStreaming, stopping, send, stop }
}

export default useChatStream
