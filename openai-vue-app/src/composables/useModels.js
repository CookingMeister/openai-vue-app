import { ref, computed, reactive } from 'vue'

// The registry lives on the server (server/config/models.js) because the server
// is what decides which id and token cap actually reach OpenAI. The client
// fetches it once so there is no second copy of the table to drift.

const REASONING_STORAGE_KEY = 'chatApp.reasoningLevels'
const SELECTION_STORAGE_KEY = 'chatApp.providerModel'
const BUDGET_STORAGE_PREFIX = 'chatApp.ollamaBudget'

// Planning figures for an Ollama model nothing is known about yet.
export const FALLBACK_CONTEXT = 4096
const RESERVED_OUTPUT = 1024

const registry = reactive({
    defaultModelKey: null,
    historyTokenCap: 100000,
    systemPromptTokens: 0,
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

// --- Ollama models ---

// Metadata is for planning only. Never send num_ctx merely because a model
// advertises a large context, and never persist transient load state.
export const withDetails = (model, details) => {
    const contextWindow = model.runtimeContext ?? details?.configuredContext ?? FALLBACK_CONTEXT

    return {
        ...model,
        details,
        contextWindow,
        defaultMax: Math.min(RESERVED_OUTPUT, Math.floor(contextWindow / 2)),
    }
}

// `running` is the server's list of loaded models, or null when it is unknown.
const toOllamaModel = (id, running, details) => {
    const active = running?.find((m) => m.name === id)

    return withDetails(
        {
            key: id,
            id,
            label: id,
            loaded: running ? !!active : null,
            runtimeContext: active?.contextWindow ?? null,
        },
        details,
    )
}

// Saved per profile and model. A null entry means the budget was cleared this
// session, which has to win over whatever storage still holds.
const budgets = reactive(new Map())
const budgetKey = (id, model) => `${BUDGET_STORAGE_PREFIX}:${id}:${model}`

const savedBudget = (id, model) => {
    const key = budgetKey(id, model)
    if (budgets.has(key)) return budgets.get(key)

    try {
        const { contextWindow, defaultMax, setContext } = JSON.parse(localStorage.getItem(key)) || {}
        const valid =
            Number.isInteger(contextWindow) &&
            Number.isInteger(defaultMax) &&
            typeof setContext === 'boolean'

        return valid ? { contextWindow, defaultMax, setContext } : null
    } catch {
        return null // Storage may be unavailable.
    }
}

const saveBudget = (id, model, budget) => {
    const key = budgetKey(id, model)
    budgets.set(key, budget ? { ...budget } : null)

    try {
        if (budget) localStorage.setItem(key, JSON.stringify(budget))
        else localStorage.removeItem(key)
    } catch (err) {
        console.warn('Failed to save the token budget:', err)
    }
}

const listModels = async (id, signal) => {
    if (id === 'openai') return cloudModels.value

    const res = await fetch(`/api/models/${encodeURIComponent(id)}`, { signal })
    // A dev proxy with no backend behind it answers with an empty body.
    const data = await res.json().catch(() => null)

    if (!res.ok || !data) {
        throw new Error(data?.error || `Could not list models (HTTP ${res.status})`)
    }

    return data.models.map((name) => {
        const known = id === provider.value ? models.value.find((m) => m.key === name) : null
        return toOllamaModel(name, data.running, known?.details)
    })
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
                : [toOllamaModel(current), ...list]
        }

        choices.value = list
        if (!list.length) discoveryError.value = 'No installed models found.'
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
            models.value = [toOllamaModel(saved.key)]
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
            registry.systemPromptTokens = data.systemPromptTokens ?? 0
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
        return ollamaBudget.value ? { ...model, ...ollamaBudget.value } : model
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
        if (id !== 'openai') saveBudget(id, key, budget)

        pendingProvider.value = id
        discoveryError.value = ''

        if (id === 'openai') choices.value = cloudModels.value
        else if (available.some((m) => m.key === key)) choices.value = available
        else choices.value = [toOllamaModel(key), ...available]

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
        listModels,
        discoverModels,
        savedBudget,
        applyConnection,
    }
}

export default useModels
