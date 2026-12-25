import { ref, computed, reactive } from 'vue'

// The registry lives on the server (server/config/models.js) because the server
// is what decides which id and token cap actually reach OpenAI. The client
// fetches it once so there is no second copy of the table to drift.

const REASONING_STORAGE_KEY = 'chatApp.reasoningLevels'
const SELECTION_STORAGE_KEY = 'chatApp.providerModel'
const BUDGET_STORAGE_PREFIX = 'chatApp.ollamaBudget'
const DETAILS_STORAGE_PREFIX = 'chatApp.ollamaDetails'
const THINKING_STORAGE_PREFIX = 'chatApp.ollamaThinking'

// Planning figures for an Ollama model nothing is known about yet.
export const FALLBACK_CONTEXT = 4096

// What an answer should have room for: a quarter of the context, up to this. A model that
// thinks can need thousands of tokens before it writes a word.
const MAX_SUGGESTED_OUTPUT = 16384

export const suggestOutput = (contextWindow) =>
    Math.min(MAX_SUGGESTED_OUTPUT, Math.floor(contextWindow / 4))

const registry = reactive({
    defaultModelKey: null,
    historyTokenCap: 100000,
    // Without a prompt, the server uses its own text for it.
    personas: [{ id: 'default', name: 'Default', sampling: {} }],
    appRules: '',
    appRulesTokens: 0,
    personaLimits: null,
    reasoningLabels: {},
    ollamaLimits: null,
})
const models = ref([])
const currentModelKey = ref(null)
const loaded = ref(false)
const loadError = ref(null)

// The menu can browse one provider while chat still uses another: `provider`
// is what the next message goes to, `pendingProvider` and `choices` are what
// the menu is showing. Only picking a model moves one onto the other.
const providers = ref([])
const provider = ref('openai')
const pendingProvider = ref('openai')
const choices = ref([])
const discovering = ref(false)
const discoveryError = ref('')

const cloudModels = ref([])

// Keyed by model *id*, not by registry key, so a saved preference survives the
// key being renamed and follows the model if it is listed twice.
const reasoningLevels = reactive({})

let loadPromise = null

const readStoredReasoning = () => {
    try {
        const raw = localStorage.getItem(REASONING_STORAGE_KEY)
        return raw ? JSON.parse(raw) : {}
    } catch (err) {
        console.warn('Failed to load reasoning levels:', err)
        return {}
    }
}

const persistReasoning = () => {
    try {
        localStorage.setItem(REASONING_STORAGE_KEY, JSON.stringify({ ...reasoningLevels }))
    } catch (err) {
        console.warn('Failed to save reasoning levels:', err)
    }
}

const findModel = (key) =>
    models.value.find((m) => m.key === key) ||
    models.value.find((m) => m.key === registry.defaultModelKey) ||
    models.value[0] ||
    null

// --- Local models ---

// One saved value per profile and model. Kept in memory as well, so a choice
// still holds for the session when storage is unavailable. A null entry means
// "cleared", which has to win over whatever storage still holds.
const createModelStore = (prefix) => {
    const values = reactive(new Map())
    const keyFor = (id, model) => `${prefix}:${id}:${model}`

    return {
        get(id, model) {
            const key = keyFor(id, model)
            if (values.has(key)) return values.get(key)

            try {
                return JSON.parse(localStorage.getItem(key))
            } catch {
                return null
            }
        },
        set(id, model, value) {
            const key = keyFor(id, model)
            values.set(key, value)

            try {
                if (value === null) localStorage.removeItem(key)
                else localStorage.setItem(key, JSON.stringify(value))
            } catch (err) {
                console.warn(`Failed to save ${prefix}:`, err)
            }
        },
    }
}

const budgetStore = createModelStore(BUDGET_STORAGE_PREFIX)
const detailsStore = createModelStore(DETAILS_STORAGE_PREFIX)
const thinkingStore = createModelStore(THINKING_STORAGE_PREFIX)

// Metadata is for planning only. Never send num_ctx merely because a model
// advertises a large context, and never persist transient load state. What an
// inspection found does not change between sessions, so that part is kept.
export const withDetails = (model, details) => {
    const contextWindow = model.runtimeContext ?? details?.configuredContext ?? FALLBACK_CONTEXT

    return {
        ...model,
        details,
        contextWindow,
        // Whether the context is only the fallback, which can be far too low.
        contextIsGuess: model.runtimeContext == null && details?.configuredContext == null,
        defaultMax: suggestOutput(contextWindow),
    }
}

// The context each model was last given this session. A server unloads idle
// models after a few minutes but gives them the same context next time, so
// planning keeps using it.
const runtimeContexts = new Map()

// A tag typed without a version means :latest.
const findRunning = (running, tag) =>
    running?.find((m) => m.name === tag || m.name === `${tag}:latest`)

// `running` is the server's list of loaded models, or null when the check failed,
// which leaves whatever the last one found.
export const withRunning = (model, providerId, running) => {
    const key = `${providerId}:${model.key}`
    const active = findRunning(running, model.key)

    if (active?.contextWindow) runtimeContexts.set(key, active.contextWindow)

    return withDetails(
        {
            ...model,
            loaded: running ? !!active : (model.loaded ?? null),
            checkedAt: running ? Date.now() : (model.checkedAt ?? null),
            runtimeContext: runtimeContexts.get(key) ?? null,
        },
        model.details,
    )
}

const toOllamaModel = (providerId, tag, running) =>
    withRunning(
        { key: tag, id: tag, label: tag, details: detailsStore.get(providerId, tag) },
        providerId,
        running,
    )

const savedBudget = (id, model) => {
    const { contextWindow, defaultMax, setContext } = budgetStore.get(id, model) || {}
    const valid =
        Number.isInteger(contextWindow) &&
        Number.isInteger(defaultMax) &&
        typeof setContext === 'boolean'

    return valid ? { contextWindow, defaultMax, setContext } : null
}

// What `think` accepts for a model: null while unknown, empty when it cannot
// think. A server that does not list values still takes plain on and off.
export const thinkingValues = (details) => {
    if (details?.thinking == null) return null
    if (!details.thinking) return []
    return details.thinkingValues ?? [true, false]
}

export const thinkingLabel = (value) => {
    if (typeof value === 'boolean') return value ? 'On' : 'Off'
    if (value === 'xhigh') return 'X High'
    return value.charAt(0).toUpperCase() + value.slice(1)
}

// Changes what is known about a profile's models wherever they are listed. Which
// model chat uses is not affected.
const updateListed = (id, change) => {
    if (id === provider.value) models.value = models.value.map(change)
    if (id === pendingProvider.value) choices.value = choices.value.map(change)
}

// Takes in what a server said about its loaded models. Some describe them along
// with it, which saves an inspection.
const noteRunning = (id, { running = null, details } = {}) => {
    for (const [tag, known] of Object.entries(details || {})) detailsStore.set(id, tag, known)

    updateListed(id, (m) =>
        withRunning({ ...m, details: details?.[m.key] ?? m.details }, id, running),
    )
    return running
}

// Asks which models are loaded. Only called after something that contacted the
// server anyway, never on startup or on a timer. Resolves with null if unknown.
const checkRunning = async (id, signal) => {
    let answer

    try {
        const res = await fetch(`/api/models/${encodeURIComponent(id)}/running`, { signal })
        if (res.ok) answer = await res.json()
    } catch {
        // Load state is a detail: whatever prompted this has already succeeded.
    }

    return noteRunning(id, answer)
}

// Loads or unloads a model. Resolves with the models that are loaded afterwards.
const changeLoaded = async (action, id, tag, signal) => {
    const res = await fetch(`/api/models/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: tag }),
        signal,
    })
    const data = await res.json().catch(() => null)

    if (!res.ok || !data) {
        throw new Error(data?.error || `Could not ${action} the model (HTTP ${res.status})`)
    }

    return noteRunning(id, data)
}

// Loads a model to learn the context it gets.
const loadModel = (id, tag, signal) => changeLoaded('load', id, tag, signal)

// Frees a model's memory. Resolves with false if the server is still using it, in
// which case it is unloaded as soon as the answer is complete.
const unloadModel = async (id, tag) => !findRunning(await changeLoaded('unload', id, tag), tag)

const listModels = async (id, signal) => {
    if (id === 'openai') return cloudModels.value

    const res = await fetch(`/api/models/${encodeURIComponent(id)}`, { signal })
    // A dev proxy with no backend behind it answers with an empty body.
    const data = await res.json().catch(() => null)

    if (!res.ok || !data) {
        throw new Error(data?.error || `Could not list models (HTTP ${res.status})`)
    }

    noteRunning(id, data)
    return data.models.map((tag) => toOllamaModel(id, tag, data.running))
}

// Reads one model's metadata without loading it.
const inspectModel = async (id, tag, signal) => {
    const res = await fetch(`/api/models/${encodeURIComponent(id)}/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: tag }),
        signal,
    })
    const details = await res.json().catch(() => null)

    if (!res.ok || !details) {
        throw Object.assign(
            new Error(details?.error || `Inspection failed (HTTP ${res.status})`),
            { needsLoading: !!details?.needsLoading },
        )
    }

    detailsStore.set(id, tag, details)

    updateListed(id, (m) => (m.key === tag ? withDetails(m, details) : m))
    return details
}

const discoverModels = async (id) => {
    if (discovering.value) return

    pendingProvider.value = id
    discoveryError.value = ''
    choices.value = []
    discovering.value = true

    try {
        const list = await listModels(id)

        // A refresh updates the active meter without switching the selected tag.
        if (id === provider.value && id !== 'openai') {
            const current = currentModelKey.value
            models.value = list.some((m) => m.key === current)
                ? list
                : [toOllamaModel(id, current), ...list]
        }

        choices.value = list
        if (!list.length) discoveryError.value = 'No models found.'
    } catch (err) {
        discoveryError.value = err.message
    } finally {
        discovering.value = false
    }
}

// Restores the last selection without probing an inference server on startup.
const restoreSelection = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(SELECTION_STORAGE_KEY))
        if (!saved?.key || !saved.provider) return

        if (saved.provider !== 'openai') {
            provider.value = saved.provider
            models.value = [toOllamaModel(saved.provider, saved.key)]
            currentModelKey.value = saved.key
        } else if (cloudModels.value.some((m) => m.key === saved.key)) {
            currentModelKey.value = saved.key
        }
    } catch (err) {
        console.warn('Failed to restore the model selection:', err)
    }
}

export const useModels = () => {
    const loadModels = async () => {
        if (loadPromise) return loadPromise

        loadPromise = (async () => {
            const res = await fetch('/api/models')
            if (!res.ok) throw new Error(`Failed to load models (${res.status})`)

            const data = await res.json()

            providers.value = data.providers || [{ id: 'openai', label: 'OpenAI' }]
            registry.ollamaLimits = data.ollamaLimits || null
            cloudModels.value = data.models || []
            models.value = cloudModels.value
            registry.defaultModelKey = data.defaultModelKey
            registry.historyTokenCap = data.historyTokenCap ?? 100000
            registry.personas = data.personas ?? registry.personas
            registry.appRules = data.appRules ?? ''
            registry.appRulesTokens = data.appRulesTokens ?? 0
            registry.personaLimits = data.personas ? data.personaLimits : null
            registry.reasoningLabels = data.reasoningLabels || {}

            Object.assign(reasoningLevels, readStoredReasoning())

            if (!currentModelKey.value) {
                currentModelKey.value = data.defaultModelKey
            }

            restoreSelection()
            pendingProvider.value = provider.value
            choices.value = models.value
            loaded.value = true
            return models.value
        })().catch((err) => {
            loadError.value = err.message
            loadPromise = null
            throw err
        })

        return loadPromise
    }

    // Undefined rather than null when there is none, so it is left out of the
    // request body and the server keeps its own settings.
    const ollamaBudget = computed(() => {
        if (provider.value === 'openai') return undefined
        return savedBudget(provider.value, currentModelKey.value) || undefined
    })

    const activeModel = computed(() => {
        const model = findModel(currentModelKey.value)
        return ollamaBudget.value
            ? { ...model, ...ollamaBudget.value, contextIsGuess: false }
            : model
    })

    const reasoningOptions = computed(() => activeModel.value?.reasoningOptions ?? null)

    const supportsReasoning = computed(() => !!reasoningOptions.value?.length)

    // Mirrors the server's resolveReasoning so the UI never shows a level the
    // request would silently replace.
    const normalizeReasoning = (effort, model = activeModel.value) => {
        const options = model?.reasoningOptions
        if (!options?.length) return null

        // 'none' maps to 'minimal' on models whose lowest level is minimal.
        if (effort === 'none' && options.includes('minimal')) return 'minimal'
        if (effort && options.includes(effort)) return effort

        const fallback = model.defaultReasoning
        if (fallback && options.includes(fallback)) return fallback

        return options[0]
    }

    const activeReasoning = computed(() => {
        const model = activeModel.value
        if (!model?.id) return null
        return normalizeReasoning(reasoningLevels[model.id], model)
    })

    const setReasoning = (effort) => {
        const model = activeModel.value
        if (!model?.id) return

        const normalized = normalizeReasoning(effort, model)
        if (!normalized) return

        reasoningLevels[model.id] = normalized
        persistReasoning()
    }

    // --- Thinking (local models) ---

    const thinkingOptions = computed(() =>
        provider.value === 'openai' ? [] : thinkingValues(activeModel.value?.details),
    )

    // Null is the model's own default. So is a saved choice that the model is
    // known not to offer, since the server would fall back to that anyway.
    const activeThinking = computed(() => {
        if (provider.value === 'openai') return null

        const saved = thinkingStore.get(provider.value, currentModelKey.value)
        const options = thinkingOptions.value

        return options && !options.includes(saved) ? null : saved
    })

    const setThinking = (value) => {
        if (provider.value === 'openai') return
        thinkingStore.set(provider.value, currentModelKey.value, value)
    }

    // Picks from what the menu is showing, which is also what switches provider.
    const setModel = (key) => {
        if (!choices.value.some((m) => m.key === key)) return

        provider.value = pendingProvider.value
        models.value = choices.value
        currentModelKey.value = key

        try {
            localStorage.setItem(
                SELECTION_STORAGE_KEY,
                JSON.stringify({ provider: provider.value, key }),
            )
        } catch (err) {
            console.warn('Failed to save the model selection:', err)
        }
    }

    // Commits the Connections draft. Testing a profile there must not reroute
    // chat, so nothing above changes until this runs.
    const applyConnection = (id, key, available, budget) => {
        if (id !== 'openai') budgetStore.set(id, key, budget ? { ...budget } : null)

        pendingProvider.value = id
        discoveryError.value = ''

        if (id === 'openai') choices.value = cloudModels.value
        else if (available.some((m) => m.key === key)) choices.value = available
        else choices.value = [toOllamaModel(id, key), ...available]

        setModel(key)
    }

    const reasoningLabel = (effort) => registry.reasoningLabels[effort] || effort

    return {
        models,
        registry,
        loaded,
        loadError,
        currentModelKey,
        activeModel,
        activeReasoning,
        reasoningOptions,
        supportsReasoning,
        loadModels,
        setModel,
        setReasoning,
        reasoningLabel,
        providers,
        provider,
        pendingProvider,
        choices,
        cloudModels,
        discovering,
        discoveryError,
        ollamaBudget,
        thinkingOptions,
        activeThinking,
        setThinking,
        listModels,
        inspectModel,
        checkRunning,
        loadModel,
        unloadModel,
        discoverModels,
        savedBudget,
        applyConnection,
    }
}

export default useModels
