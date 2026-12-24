import { ref, reactive, computed } from 'vue'

import {
    saveEmbeddings,
    getAllEmbeddings,
    getEmbeddedSources,
    getSourcesEmbeddedBy,
    deleteEmbeddingsForSource,
    clearAllEmbeddings,
} from '@/utils/embeddingsDb.js'
import { canEmbed, DEFAULT_EMBEDDER, getEmbedder } from '@/utils/embedders.js'
import { chunkTextByTokens, sliceByTokenEstimate, estimateTokens, cosineSim } from '@/composables/useTokens.js'

// Retrieval-augmented generation. The provider the user chose embeds the text, and
// the index itself stays in the browser: the documents are the user's, and only
// passages that match a question go to the chat model.

const RAG_SETTINGS_KEY = 'chatApp.ragSettings'
const ENABLED_SOURCES_KEY = 'chatApp.enabledRagSources'

// Saved overrides win over these presets, which means editing a preset does
// nothing for anyone who has ever opened the RAG settings modal --
// submitting it persists the whole object, so every field becomes an
// "override" whether the user changed it or not. Bump this whenever the
// presets change so stale overrides are discarded on next load.
export const RAG_PRESET_VERSION = 3

export const DEFAULT_RAG_SETTINGS = {
    budgetTokens: 8000,
    minSnippetTokens: 250,
    topK: 6,
    embeddingProvider: DEFAULT_EMBEDDER,
    minSim: getEmbedder(DEFAULT_EMBEDDER).minSim,
    chunkingTokens: 500,
    overlapTokens: 64,
}

// A tool-round result is paid for on top of the context already sent, so it is
// capped below the pre-injection budget.
const SEARCH_TOOL_MAX_TOP_K = 20

const clampInt = (v, min, max, fallback) => {
    const n = Number.isFinite(+v) ? Math.round(+v) : fallback
    return Math.min(max, Math.max(min, n))
}

const clampNum = (v, min, max, fallback) => {
    const n = Number.isFinite(+v) ? +v : fallback
    return Math.min(max, Math.max(min, n))
}

// With the overlap and the prompt around it, a chunk still has to fit the 8,192
// tokens the embedding model reads.
export const MAX_CHUNK_TOKENS = 6000

export const normalizeRagSettings = (raw = {}) => ({
    embeddingProvider: canEmbed(raw.embeddingProvider) ? raw.embeddingProvider : DEFAULT_EMBEDDER,
    topK: clampInt(raw.topK, 1, 32, DEFAULT_RAG_SETTINGS.topK),
    minSim: clampNum(raw.minSim, 0, 1, getEmbedder(raw.embeddingProvider).minSim),
    chunkingTokens: clampInt(raw.chunkingTokens, 200, MAX_CHUNK_TOKENS, DEFAULT_RAG_SETTINGS.chunkingTokens),
    budgetTokens: clampInt(raw.budgetTokens, 1000, 20000, DEFAULT_RAG_SETTINGS.budgetTokens),
    overlapTokens: clampInt(raw.overlapTokens, 0, 1024, DEFAULT_RAG_SETTINGS.overlapTokens),
    minSnippetTokens: clampInt(raw.minSnippetTokens, 50, 1000, DEFAULT_RAG_SETTINGS.minSnippetTokens),
})

// --- shared state ---

const settings = reactive({ ...DEFAULT_RAG_SETTINGS })
const sources = ref([]) // every embedded source name
const enabledSources = ref([]) // the subset the user has ticked
// Indexed by another model than the one in use, so not searchable until indexed again.
const outdatedSources = ref([])
const docContext = ref('')
const docName = ref('')
const busy = ref(false)
const progress = ref('')
// What the last retrieval actually cost, so the context budget can account for
// RAG without guessing.
const lastResolvedRagTokens = ref(0)

const loadStoredSettings = () => {
    try {
        const raw = JSON.parse(localStorage.getItem(RAG_SETTINGS_KEY) || 'null')

        // A stored blob written under a different preset version is discarded
        // wholesale rather than merged: its fields are indistinguishable from
        // deliberate overrides.
        // Version 2 is the exception: only the similarity scale changed with it.
        if (raw?.version === 2) {
            return normalizeRagSettings({ ...raw.settings, minSim: DEFAULT_RAG_SETTINGS.minSim })
        }

        if (!raw || raw.version !== RAG_PRESET_VERSION) return { ...DEFAULT_RAG_SETTINGS }

        return normalizeRagSettings(raw.settings || {})
    } catch {
        return { ...DEFAULT_RAG_SETTINGS }
    }
}

const persistSettings = () => {
    try {
        localStorage.setItem(
            RAG_SETTINGS_KEY,
            JSON.stringify({ version: RAG_PRESET_VERSION, settings: { ...settings } }),
        )
    } catch (err) {
        console.warn('Failed to save RAG settings:', err)
    }
}

const persistEnabledSources = () => {
    try {
        localStorage.setItem(ENABLED_SOURCES_KEY, JSON.stringify(enabledSources.value))
    } catch (err) {
        console.warn('Failed to save enabled sources:', err)
    }
}

const readStoredEnabledSources = () => {
    try {
        const raw = JSON.parse(localStorage.getItem(ENABLED_SOURCES_KEY) || 'null')
        return Array.isArray(raw) ? raw.filter((s) => typeof s === 'string') : null
    } catch {
        return null
    }
}

// --- embeddings API ---

// A question and a passage are embedded differently, which is what `kind` says.
const fetchEmbeddings = async (texts, { provider, kind, title, signal }) => {
    const res = await fetch('/api/embeddings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, input: texts, kind, title }),
        signal,
    })

    if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body?.error || `Embeddings request failed (${res.status})`)
    }

    const { model, embeddings } = await res.json()

    if (model !== getEmbedder(provider).model) {
        throw new Error('The server uses a different embedding model. Reload the page.')
    }

    if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
        throw new Error('Embeddings response did not match the request')
    }

    return embeddings
}

export const useRag = () => {
    const hasEmbeddings = computed(() => sources.value.length > 0)

    const searchableSources = computed(() =>
        enabledSources.value.filter((name) => !outdatedSources.value.includes(name)),
    )

    const canSearchDocuments = computed(() => searchableSources.value.length > 0)

    // A source list that no longer matches what is in the store leaves stale
    // names ticked; reconcile rather than trusting localStorage.
    const refreshSources = async () => {
        const current = new Set(await getSourcesEmbeddedBy(getEmbedder(settings.embeddingProvider).model))

        sources.value = await getEmbeddedSources()
        outdatedSources.value = sources.value.filter((name) => !current.has(name))

        const stored = readStoredEnabledSources()
        const available = new Set(sources.value)

        enabledSources.value =
            stored === null
                ? [...sources.value] // no stored preference: everything is on
                : stored.filter((name) => available.has(name))

        persistEnabledSources()
        return sources.value
    }

    const init = async () => {
        Object.assign(settings, loadStoredSettings())
        await refreshSources()
    }

    // Another embedding model changes which files can be searched.
    const updateSettings = async (partial) => {
        const next = normalizeRagSettings({ ...settings, ...partial })
        if (busy.value && next.embeddingProvider !== settings.embeddingProvider) {
            throw new Error('Wait until indexing has finished.')
        }

        Object.assign(settings, next)
        persistSettings()
        await refreshSources()
    }

    const setEnabledSources = (names) => {
        const available = new Set(sources.value)
        enabledSources.value = (names || []).filter((n) => available.has(n))
        persistEnabledSources()
    }

    const toggleSource = (name) => {
        const next = new Set(enabledSources.value)
        next.has(name) ? next.delete(name) : next.add(name)
        setEnabledSources([...next])
    }

    // --- indexing ---

    // Replaces everything stored for a source, once all of it has been embedded:
    // a failure halfway leaves the old index as it was.
    const indexChunks = async (chunks, sourceName) => {
        const stored = []
        const provider = settings.embeddingProvider
        const { model, batch: batchSize } = getEmbedder(provider)

        for (let start = 0; start < chunks.length; start += batchSize) {
            const batch = chunks.slice(start, start + batchSize)

            progress.value = `Embedding ${sourceName}: ${start + 1}-${start + batch.length} of ${chunks.length}...`

            const vectors = await fetchEmbeddings(
                batch.map((c) => c.text),
                { provider, kind: 'document', title: sourceName },
            )

            stored.push(
                ...batch.map((chunk, j) => ({
                    // Deterministic id, so re-embedding a file replaces its
                    // chunks instead of accumulating duplicates.
                    id: `${sourceName}::${start + j}`,
                    embedding: vectors[j],
                    text: chunk.text,
                    tokens: chunk.tokens,
                    metadata: {
                        source: sourceName,
                        model,
                        chunkIndex: start + j,
                        totalChunks: chunks.length,
                        createdAt: new Date().toISOString(),
                    },
                })),
            )
        }

        // Old chunks first: a shorter re-embed of the same file would
        // otherwise leave the tail of the previous run orphaned in the
        // index, still matching searches.
        await deleteEmbeddingsForSource(sourceName)
        await saveEmbeddings(stored)
        await refreshSources()

        return stored.length
    }

    const embedText = async (text, sourceName) => {
        if (!text?.trim()) throw new Error(`No text content to embed from ${sourceName}`)

        busy.value = true
        progress.value = 'Chunking...'

        try {
            const chunks = chunkTextByTokens(text, settings.chunkingTokens, settings.overlapTokens)

            if (!chunks.length) {
                throw new Error('No chunks generated (the text may be empty after extraction).')
            }

            const count = await indexChunks(chunks, sourceName)

            // Newly added sources are searched by default.
            if (!enabledSources.value.includes(sourceName)) {
                setEnabledSources([...enabledSources.value, sourceName])
            }

            return count
        } finally {
            busy.value = false
        }
    }

    // The text of every chunk is stored beside its vector, so changing model
    // does not need the original files.
    const reindexOutdated = async () => {
        const names = [...outdatedSources.value]
        busy.value = true

        try {
            for (const name of names) {
                const chunks = await getAllEmbeddings({ sources: [name] })
                chunks.sort((a, b) => a.metadata.chunkIndex - b.metadata.chunkIndex)

                try {
                    await indexChunks(chunks, name)
                } catch (err) {
                    throw new Error(`${name}: ${err.message}`)
                }
            }

            return names.length
        } finally {
            busy.value = false
        }
    }

    // Indexing saves what it holds when it ends, which would bring back anything
    // deleted in the meantime.
    const requireIdle = () => {
        if (busy.value) throw new Error('Wait until indexing has finished.')
    }

    const removeSource = async (name) => {
        requireIdle()
        await deleteEmbeddingsForSource(name)
        await refreshSources()
    }

    const clearEmbeddings = async () => {
        requireIdle()
        const count = await clearAllEmbeddings()
        await refreshSources()
        return count
    }

    // --- document context (a whole file inlined, no retrieval) ---

    const setDocContext = (text, name) => {
        docContext.value = text || ''
        docName.value = name || ''
    }

    const clearDocContext = () => {
        docContext.value = ''
        docName.value = ''
    }

    // --- retrieval ---

    const retrieve = async (query, options = {}) => {
        const {
            topK = settings.topK,
            minSim = settings.minSim,
            budgetTokens = settings.budgetTokens,
            minSnippetTokens = settings.minSnippetTokens,
            sources: requestedSources = searchableSources.value,
            maxChunksPerSource = 2,
            // Citations the model already has from this turn. Numbering carries
            // on from them, so [1] never means two different passages.
            known = [],
            signal,
        } = options

        // An explicit empty list means "search nothing", not "search everything".
        if (Array.isArray(requestedSources) && requestedSources.length === 0) {
            return { context: '', citations: [] }
        }

        const vectors = await getAllEmbeddings(
            requestedSources?.length ? { sources: requestedSources } : {},
        )

        if (!vectors.length) return { context: '', citations: [] }

        // With a narrowed source set, allow more chunks each so the topK budget
        // is not wasted: topK 12 over 2 sources gives 6 apiece, not 2.
        const effectiveMaxChunks = requestedSources?.length
            ? Math.max(maxChunksPerSource, Math.floor(topK / requestedSources.length))
            : maxChunksPerSource

        const [queryEmbedding] = await fetchEmbeddings([query], {
            provider: settings.embeddingProvider,
            kind: 'query',
            signal,
        })

        // Score into a compact {row, similarity} list. Copying every stored
        // record just to hang a score off it allocates one object per chunk per
        // search, and the sort then shuffles records carrying their text and
        // embedding around. Filtering during the scan keeps the sort small too.
        const ranked = []

        for (let i = 0; i < vectors.length; i += 1) {
            const similarity = cosineSim(queryEmbedding, vectors[i]?.embedding)

            if (similarity >= minSim) ranked.push({ row: i, similarity })
        }

        ranked.sort((a, b) => b.similarity - a.similarity)

        const perSource = new Map()
        const scored = []

        for (const entry of ranked) {
            const vector = vectors[entry.row]
            const src = vector.metadata?.source || ''
            const count = perSource.get(src) || 0

            if (count >= effectiveMaxChunks) continue

            perSource.set(src, count + 1)
            scored.push({ vector, similarity: entry.similarity })

            if (scored.length >= topK) break
        }

        // Each chunk gets an equal share of the budget as a soft ceiling, so a
        // single large early chunk cannot consume everything before lower-ranked
        // chunks are reached. Chunks still expand into unused headroom, but
        // never shrink below minSnippetTokens.
        const fairShare = Math.ceil(budgetTokens / Math.max(1, topK))

        // Only snippets that made it into the context are cited: a source the
        // model never saw must not be credited with the answer.
        const blocks = []
        const citations = []
        let usedTokens = 0
        let nextIdx = Math.max(0, ...known.map((c) => c.idx)) + 1

        for (let i = 0; i < scored.length; i++) {
            const s = scored[i]
            const remaining = budgetTokens - usedTokens

            if (remaining <= 0) break

            const wantTokens = Math.min(remaining, Math.max(minSnippetTokens, fairShare))
            const snippet = sliceByTokenEstimate(s.vector.text.trim(), wantTokens)

            if (!snippet) continue

            const { source, chunkIndex } = s.vector.metadata
            const seen = known.find((c) => c.source === source && c.chunkIndex === chunkIndex)
            const idx = seen ? seen.idx : nextIdx++

            blocks.push(
                `[${idx}] (source: ${source}, chunk: ${chunkIndex}, score: ${s.similarity.toFixed(3)})\n${snippet}`,
            )

            citations.push({
                idx,
                source,
                chunkIndex,
                similarity: s.similarity,
            })

            usedTokens += estimateTokens(snippet)
        }

        return { context: blocks.join('\n\n-----\n\n'), citations, tokens: usedTokens }
    }

    // Never let a retrieval failure take the whole turn down: answering without
    // context beats not answering.
    const safeRetrieve = async (query, options = {}) => {
        try {
            const result = await retrieve(query, options)

            lastResolvedRagTokens.value = result.tokens || 0

            return result
        } catch (err) {
            lastResolvedRagTokens.value = 0
            if (options.signal?.aborted) return { context: '', citations: [] }

            console.warn('RAG retrieval failed, continuing without embeddings:', err)

            return { context: '', citations: [], error: err.message }
        }
    }

    // --- search_documents tool handler ---

    // Resolves what the model asked for against what actually exists. The
    // distinction between "nothing embedded", "all disabled" and "no such file"
    // matters: each needs a different instruction, or the model either retries
    // forever or gives up when it should retry.
    const resolveSearchableSources = (requested) => {
        const enabled = searchableSources.value

        if (!sources.value.length) return { reason: 'none-embedded', sources: [] }
        if (!enabled.length) return { reason: 'all-disabled', sources: [] }

        if (!Array.isArray(requested) || requested.length === 0) {
            return { reason: 'ok', sources: enabled }
        }

        const lookup = new Map(enabled.map((name) => [name.toLowerCase(), name]))
        const matched = []
        const unmatched = []

        for (const name of requested) {
            const hit = lookup.get(String(name || '').toLowerCase())
            hit ? matched.push(hit) : unmatched.push(name)
        }

        if (!matched.length) {
            // Suggest near misses by substring: the model usually asks for a
            // recognisable fragment of the real name.
            const suggestions = enabled.filter((name) =>
                unmatched.some((u) => {
                    const needle = String(u || '').toLowerCase()
                    return needle && name.toLowerCase().includes(needle.slice(0, 6))
                }),
            )

            return { reason: 'no-match', sources: [], unmatched, suggestions }
        }

        return { reason: 'ok', sources: matched, unmatched }
    }

    // Files that exist but are left out of searches. The model cannot change that,
    // so it has to pass it on rather than try again.
    const explainUnsearchable = (names = []) => {
        const listed = (group) =>
            names
                .map((n) => String(n || '').toLowerCase())
                .flatMap((n) => group.filter((name) => name.toLowerCase() === n))
                .map((name) => `"${name}"`)
                .join(', ')

        const outdated = listed(outdatedSources.value)
        const unticked = listed(
            sources.value.filter(
                (name) =>
                    !enabledSources.value.includes(name) && !outdatedSources.value.includes(name),
            ),
        )

        return [
            outdated &&
                `${outdated} cannot be searched until re-indexed. Tell the user to press Re-index below the message box.`,
            unticked &&
                `${unticked} is unticked in the user's RAG Settings. Tell them to tick it there if they want it searched.`,
        ]
            .filter(Boolean)
            .join(' ')
    }

    // `known` is the turn's citations so far and `maxTokens` what its context
    // still has room for.
    const searchDocuments = async (
        { query, sources: requested, top_k: topK } = {},
        { known = [], maxTokens = Infinity, signal } = {},
    ) => {
        const text = typeof query === 'string' ? query.trim() : ''

        if (!text) return { ok: false, error: 'A non-empty query is required.' }

        const resolved = resolveSearchableSources(requested)
        const unsearchable = explainUnsearchable(resolved.unmatched)

        if (resolved.reason === 'none-embedded') {
            return {
                ok: true,
                found: 0,
                snippets: [],
                note: 'The search did not run: the user has not embedded any documents, so the index is empty. Tell them to add documents first. Do not retry.',
            }
        }

        if (resolved.reason === 'all-disabled') {
            return {
                ok: true,
                found: 0,
                snippets: [],
                note: 'The search did not run: the user has unchecked every document source in settings. This is their setting, not an error. Do not retry.',
            }
        }

        if (resolved.reason === 'no-match' && unsearchable) {
            return {
                ok: true,
                found: 0,
                snippets: [],
                available_sources: searchableSources.value,
                note: `The search did not run. ${unsearchable}`,
            }
        }

        if (resolved.reason === 'no-match') {
            const named = resolved.unmatched.map((n) => `"${n}"`).join(', ')
            const hint = resolved.suggestions.length
                ? ` Did you mean ${resolved.suggestions.map((s) => `"${s}"`).join(' or ')}?`
                : ''

            return {
                ok: true,
                found: 0,
                snippets: [],
                available_sources: searchableSources.value,
                unmatched_sources: resolved.unmatched,
                did_you_mean: resolved.suggestions,
                note: `The search did not run because no embedded document is named ${named}.${hint} Document search itself is working and enabled. Retry with an exact name from available_sources, or omit sources to search all of them.`,
            }
        }

        const limit =
            topK == null
                ? Math.min(settings.topK, SEARCH_TOOL_MAX_TOP_K)
                : clampInt(topK, 1, SEARCH_TOOL_MAX_TOP_K, settings.topK)

        const result = await retrieve(text, {
            topK: limit,
            sources: resolved.sources,
            budgetTokens: Math.min(settings.budgetTokens, 6000, maxTokens),
            known,
            signal,
        })

        if (!result.citations.length) {
            return {
                ok: true,
                found: 0,
                snippets: [],
                available_sources: searchableSources.value,
                note: `Nothing in the enabled documents matched "${text}" above the similarity threshold. The search itself worked. Try different wording once; if that also returns nothing, say the documents do not appear to cover it. ${unsearchable}`.trim(),
            }
        }

        return {
            ok: true,
            found: result.citations.length,
            snippets: result.citations,
            context: result.context,
            ...(unsearchable ? { note: unsearchable } : {}),
        }
    }

    return {
        settings,
        sources,
        enabledSources,
        outdatedSources,
        searchableSources,
        docContext,
        docName,
        busy,
        progress,
        lastResolvedRagTokens,
        hasEmbeddings,
        canSearchDocuments,
        init,
        refreshSources,
        updateSettings,
        setEnabledSources,
        toggleSource,
        embedText,
        reindexOutdated,
        removeSource,
        clearEmbeddings,
        setDocContext,
        clearDocContext,
        retrieve,
        safeRetrieve,
        searchDocuments,
    }
}

export default useRag
