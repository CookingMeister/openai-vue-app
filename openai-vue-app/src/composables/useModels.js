import { ref, computed, reactive } from 'vue'

// The registry lives on the server (server/config/models.js) because the server
// is what decides which id and token cap actually reach OpenAI. The client
// fetches it once so there is no second copy of the table to drift.

const REASONING_STORAGE_KEY = 'chatApp.reasoningLevels'

const models = ref([])
const providers = ref([])
const provider = ref('openai')
const pendingProvider = ref('openai')
const discovering = ref(false)
const discoveryError = ref('')
const choices = ref([])
const preference = 'chatApp.providerModel'
let cloudModels = []

// Metadata is for planning only. Never send num_ctx merely because a model
// advertises a large context, and never persist transient load state.
export function withDetails(model, details) {
    const contextWindow = model.runtimeContext ?? details?.configuredContext ?? 4096
    return { ...model, details, contextWindow, defaultMax: Math.min(1024, Math.floor(contextWindow / 2)) }
}

function localModel(id, running, details) {
    const loaded = running?.find(m => m.name === id)
    return withDetails({ key: id, id, label: id,
        loaded: running ? !!loaded : null, runtimeContext: loaded?.contextWindow ?? null }, details)
}
const budgets = reactive(new Map())
const budgetKey = (id, model) => `chatApp.ollamaBudget:${id}:${model}`

function savedBudget(id, model) {
    const key = budgetKey(id, model)
    if (budgets.has(key)) return budgets.get(key)
    try {
        const saved = JSON.parse(localStorage.getItem(key))
        if (Number.isInteger(saved?.contextWindow) && Number.isInteger(saved?.defaultMax) &&
            typeof saved?.setContext === 'boolean') {
            const { contextWindow, defaultMax, setContext } = saved
            return { contextWindow, defaultMax, setContext }
        }
    } catch { /* Storage may be unavailable. */ }
}

async function listModels(id, signal) {
    if (id === 'openai') return cloudModels
    const res = await fetch(`/api/models/${encodeURIComponent(id)}`, { signal })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Discovery failed')
    return data.models.map(name => {
        const details = id === provider.value ? models.value.find(m => m.key === name)?.details : undefined
        return localModel(name, data.running, details)
    })
}

async function discoverModels(id) {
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
            models.value = list.some(m => m.key === current) ? list : [localModel(current), ...list]
        }
        choices.value = list
        if (!choices.value.length) discoveryError.value = 'No installed models found.'
    } catch (err) {
        discoveryError.value = err.message
    } finally {
        discovering.value = false
    }
}
const registry = reactive({
    defaultModelKey: null,
    historyTokenCap: 100000,
    systemPromptTokens: 0,
    reasoningLabels: {},
})
const currentModelKey = ref(null)
const loaded = ref(false)
const loadError = ref(null)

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

export const useModels = () => {
    const loadModels = async () => {
        if (loadPromise) return loadPromise

        loadPromise = (async () => {
            const res = await fetch('/api/models')
            if (!res.ok) throw new Error(`Failed to load models (${res.status})`)

            const data = await res.json()

            providers.value = data.providers || [{ id: 'openai', label: 'OpenAI' }]
            registry.ollamaLimits = data.ollamaLimits
            cloudModels = data.models || []
            models.value = cloudModels
            registry.defaultModelKey = data.defaultModelKey
            registry.historyTokenCap = data.historyTokenCap ?? 100000
            registry.systemPromptTokens = data.systemPromptTokens ?? 0
            registry.reasoningLabels = data.reasoningLabels || {}

            Object.assign(reasoningLevels, readStoredReasoning())

            if (!currentModelKey.value) {
                currentModelKey.value = data.defaultModelKey
            }

            // Restore the selection without probing an inference server on startup.
            try {
                const saved = JSON.parse(localStorage.getItem(preference))
                if (saved?.key && saved.provider !== 'openai') {
                    provider.value = saved.provider
                    models.value = [localModel(saved.key)]
                    currentModelKey.value = saved.key
                } else if (cloudModels.some(m => m.key === saved?.key)) {
                    currentModelKey.value = saved.key
                }
            } catch { /* Storage may be unavailable. */ }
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

    const ollamaBudget = computed(() => provider.value === 'openai' ? undefined :
        savedBudget(provider.value, currentModelKey.value))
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

    const setModel = (key) => {
        if (choices.value.some((m) => m.key === key)) {
            provider.value = pendingProvider.value
            models.value = choices.value
            currentModelKey.value = key
            try {
                localStorage.setItem(preference, JSON.stringify({ provider: provider.value, key }))
            } catch { /* Session-only selection. */ }
        }
    }

    // Only commit a modal draft on Save. Testing a profile must not reroute chat.
    const applyConnection = (id, key, available, budget) => {
        if (id !== 'openai') {
            const storageKey = budgetKey(id, key)
            budgets.set(storageKey, budget ? { ...budget } : undefined)
            try {
                if (budget) localStorage.setItem(storageKey, JSON.stringify(budget))
                else localStorage.removeItem(storageKey)
            } catch { /* Session-only preference. */ }
        }
        pendingProvider.value = id
        discoveryError.value = ''
        choices.value = id === 'openai' ? cloudModels :
            available.some(m => m.key === key) ? available : [localModel(key), ...available]
        setModel(key)
    }

    const reasoningLabel = (effort) => registry.reasoningLabels[effort] || effort

    return {
        models, providers, provider, pendingProvider, choices, discovering, discoveryError, discoverModels,
        listModels, savedBudget, applyConnection, ollamaBudget,
        get cloudModels() { return cloudModels },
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
    }
}

export default useModels
