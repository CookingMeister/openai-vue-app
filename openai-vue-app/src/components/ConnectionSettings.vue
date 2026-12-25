<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import BaseModal from '@/components/BaseModal.vue'
import {
    FALLBACK_CONTEXT,
    suggestOutput,
    thinkingLabel,
    useModels,
    withDetails,
    withRunning,
} from '@/composables/useModels.js'

// Everything here is a draft. Testing and inspecting read from the server, but
// the model in use does not change until Save.

const emit = defineEmits(['close'])

const {
    provider,
    providers,
    currentModelKey,
    models,
    registry,
    cloudModels,
    listModels,
    inspectModel,
    loadModel,
    checkRunning,
    savedBudget,
    applyConnection,
} = useModels()

const limits = registry.ollamaLimits

// --- Draft ---

// A saved profile can have been removed from the server's configuration.
const profile = ref(
    providers.value.some((p) => p.id === provider.value) ? provider.value : 'local',
)
const model = ref('')
const available = ref([])
const custom = ref(false)
const budget = ref({})

const isLocal = computed(() => profile.value !== 'openai')
const server = computed(() => providers.value.find((p) => p.id === profile.value))
const info = computed(() => available.value.find((m) => m.key === model.value))

const planned = computed(() => info.value?.contextWindow ?? FALLBACK_CONTEXT)
const plannedSource = computed(() => {
    if (info.value?.runtimeContext) return 'runtime'
    return info.value?.details?.configuredContext ? 'configured' : 'fallback'
})

const suggestedOutput = computed(() =>
    Math.min(limits?.maxOutput ?? Infinity, suggestOutput(budget.value.contextWindow)),
)

// --- Server checks ---

const testing = ref(false)
const testIsSlow = ref(false)
const testResult = ref('')
const testError = ref('')

const inspecting = ref(false)
const inspectIsSlow = ref(false)
const inspectedAt = ref('')
const inspectionError = ref('')
const needsLoading = ref(false)
const loading = ref(false)

const loadState = computed(() => {
    const { loaded, checkedAt, runtimeContext } = info.value || {}
    if (loaded == null) return ''

    const context =
        loaded && runtimeContext ? ` · ${runtimeContext.toLocaleString()} context` : ''
    const time = new Date(checkedAt).toLocaleTimeString([], { timeStyle: 'short' })

    return `${loaded ? 'Loaded' : 'Not loaded'}${context} · checked ${time}`
})

const thinkingSupport = computed(() => {
    const { thinking, thinkingValues } = info.value?.details || {}
    if (thinking == null) return 'Unknown'
    if (!thinking) return 'Not supported'

    return thinkingValues ? thinkingValues.map(thinkingLabel).join(', ') : 'Supported'
})

const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

watch(
    profile,
    (id) => {
        testResult.value = ''
        testError.value = ''

        if (id === provider.value) {
            available.value = models.value
            model.value = currentModelKey.value
        } else if (id === 'openai') {
            available.value = cloudModels.value
            model.value = registry.defaultModelKey
        } else {
            available.value = []
            model.value = ''
        }
    },
    { immediate: true },
)

watch(
    [profile, model],
    ([id, key]) => {
        inspectedAt.value = ''
        inspectionError.value = ''
        needsLoading.value = false

        const saved = isLocal.value && key ? savedBudget(id, key) : null
        custom.value = !!saved
        budget.value = saved
            ? { ...saved }
            : { contextWindow: '', defaultMax: '', setContext: false }
    },
    { immediate: true },
)

// Until a custom budget is switched on, the draft follows the detected context,
// so ticking the box starts from sensible numbers. Without a known context there are
// none: the fields stay empty, as a guess would be saved as a limit.
watch(
    [profile, model, planned, custom],
    () => {
        const isFilled = budget.value.contextWindow || budget.value.defaultMax
        if ((custom.value && isFilled) || !limits) return

        if (plannedSource.value === 'fallback') {
            budget.value.contextWindow = ''
            budget.value.defaultMax = ''
            return
        }

        budget.value.contextWindow = Math.min(
            limits.maxPlanningContext,
            Math.max(limits.minContext, planned.value),
        )
        budget.value.defaultMax = suggestedOutput.value
    },
    { immediate: true },
)

// Checks usually finish within a few frames. Nothing on screen is cleared or
// disabled while one runs, or the whole panel would flicker: the old result stays
// until the new one replaces it, and a button says it is busy only if it is slow.
const SLOW_CHECK_MS = 300

const runCheck = async (active, slow, task) => {
    if (active.value) return

    const timer = setTimeout(() => {
        slow.value = true
    }, SLOW_CHECK_MS)
    active.value = true

    try {
        await task(profile.value)
    } finally {
        clearTimeout(timer)
        active.value = false
        slow.value = false
    }
}

const testConnection = () =>
    runCheck(testing, testIsSlow, async (id) => {
        let list = null
        let error = ''

        try {
            list = await listModels(id, controller.signal)
        } catch (err) {
            error = err.message
        }

        // Another profile may have been chosen meanwhile.
        if (id !== profile.value) return

        testError.value = error
        testResult.value = list
            ? `Connected · ${list.length} model${list.length === 1 ? '' : 's'} available`
            : ''
        if (list) available.value = list
    })

// With `load`, the server loads the model first. Only for servers that cannot
// describe it otherwise, and only when asked to, as it replaces the loaded one.
const inspect = (load = false) =>
    runCheck(inspecting, inspectIsSlow, async (id) => {
        const key = model.value
        loading.value = load
        let details = null
        let running = null
        let error = ''
        let unloaded = false

        try {
            if (load) await loadModel(id, key, controller.signal)
            details = await inspectModel(id, key, controller.signal)
            running = await checkRunning(id, controller.signal)
        } catch (err) {
            error = err.message
            unloaded = !!err.needsLoading
        } finally {
            loading.value = false
        }

        if (id !== profile.value) return

        if (details) {
            const known = available.value.find((m) => m.key === key)
            const row = withDetails(known ?? { key, id: key, label: key }, details)

            available.value = [row, ...available.value.filter((m) => m.key !== key)].map((m) =>
                withRunning(m, id, running),
            )
        }

        if (key !== model.value) return

        inspectionError.value = error
        needsLoading.value = unloaded
        if (details) inspectedAt.value = new Date().toLocaleTimeString()
    })

const save = () => {
    if (!model.value) return

    applyConnection(
        profile.value,
        model.value,
        available.value,
        isLocal.value && custom.value ? budget.value : null,
    )
    emit('close')
}
</script>

<template>
    <BaseModal id="connectionsModal" title="Connections" icon="bi-plug" as="form" @close="emit('close')"
        @submit="save">
        <label class="form-label" for="connection-profile">Provider</label>
        <select id="connection-profile" v-model="profile" class="form-select">
            <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.label }}</option>
        </select>

        <template v-if="isLocal">
            <div class="d-flex align-items-center gap-2 my-2">
                <code class="text-break flex-grow-1">{{ server?.origin }}</code>
                <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap check-btn"
                    :aria-busy="testing" @click="testConnection">
                    {{ testIsSlow ? 'Testing…' : 'Test connection' }}
                </button>
            </div>
            <div v-if="testError" role="alert" class="text-danger small">{{ testError }}</div>
            <div v-else-if="testResult" role="status" class="small">{{ testResult }}</div>
            <div class="form-text">
                Configure trusted URLs in server/.env. Testing lists models without starting a chat.
            </div>
        </template>

        <label class="form-label mt-3" for="connection-model">Model</label>
        <input v-if="isLocal" id="connection-model" v-model.trim="model" class="form-control" required
            list="connection-models" maxlength="256" pattern="\S+"
            placeholder="Type a model tag or test to list models" />
        <select v-else id="connection-model" v-model="model" class="form-select" required>
            <option v-for="m in available" :key="m.key" :value="m.key">{{ m.label }}</option>
        </select>

        <template v-if="isLocal">
            <datalist id="connection-models">
                <option v-for="m in available" :key="m.key" :value="m.key" />
            </datalist>

            <div class="d-flex align-items-center gap-2 mt-2">
                <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap check-btn"
                    :disabled="!model" :aria-busy="inspecting" aria-controls="inspection-result" @click="inspect()">
                    {{ loading ? 'Loading…' : inspectIsSlow ? 'Inspecting…' : 'Inspect model' }}
                </button>
                <small v-if="loadState">{{ loadState }}</small>
            </div>

            <div id="inspection-result" aria-live="polite">
                <div v-if="needsLoading" class="alert alert-warning small mt-2 mb-0">
                    <strong>{{ inspectionError }}</strong>
                    <p class="mt-1 mb-3">
                        Loading it takes a while and replaces the loaded model for everyone using the
                        server.
                    </p>
                    <button type="button" class="btn btn-sm btn-primary check-btn" :disabled="inspecting"
                        @click="inspect(true)">
                        {{ loading ? 'Loading…' : 'Load model' }}
                    </button>
                </div>
                <div v-else-if="inspectionError" class="alert alert-danger small mt-2 mb-0" role="alert">
                    {{ inspectionError }}
                </div>
                <section v-else-if="info?.details" class="inspection-card rounded p-3 mt-2 small">
                    <strong class="text-break">
                        {{ inspectedAt ? `Inspected at ${inspectedAt}` : 'Model details' }} · {{ model }}
                    </strong>
                    <dl class="mt-2 mb-0">
                        <dt>Model maximum</dt>
                        <dd>{{ info.details.maxContext?.toLocaleString() ?? 'Unknown' }}</dd>
                        <dt>Configured context</dt>
                        <dd>{{ info.details.configuredContext?.toLocaleString() ?? 'Not specified' }}</dd>
                        <dt>Thinking</dt>
                        <dd>{{ thinkingSupport }}</dd>
                    </dl>
                </section>
            </div>

            <div v-if="!limits" class="form-text">Restart the backend and reload to enable custom budgets.</div>
            <label v-else class="d-flex gap-2 mt-3">
                <input v-model="custom" type="checkbox" class="form-check-input" />
                Custom token budget for this model
            </label>

            <div v-if="custom && limits" class="mt-2">
                <div v-if="plannedSource === 'fallback'" class="alert alert-warning small mb-3">
                    The context of this model is not known yet, so there are no numbers to suggest.
                    <p class="mt-1 mb-3">
                        Loading it shows what it gets. A server with room for one model puts it in the place of
                        the loaded one. You can also enter numbers yourself.
                    </p>
                    <button type="button" class="btn btn-sm btn-primary check-btn" :disabled="!model || inspecting"
                        @click="inspect(true)">
                        {{ loading ? 'Loading…' : 'Load model' }}
                    </button>
                </div>
                <div class="row g-2">
                    <label class="col">
                        Context window
                        <input v-model.number="budget.contextWindow" class="form-control" type="number" required
                            :min="limits.minContext"
                            :max="budget.setContext ? limits.maxContext : limits.maxPlanningContext" />
                    </label>
                    <label class="col">
                        Max output
                        <input v-model.number="budget.defaultMax" class="form-control" type="number" required
                            min="1" :max="Math.min(limits.maxOutput, (budget.contextWindow || Infinity) - 1)" />
                    </label>
                </div>
                <div class="form-text">Max output includes thinking and answer tokens.</div>
                <button v-if="suggestedOutput > budget.defaultMax" type="button"
                    class="btn btn-sm btn-outline-secondary mt-2" @click="budget.defaultMax = suggestedOutput">
                    Raise max output to {{ suggestedOutput.toLocaleString() }}
                </button>

                <label v-if="server?.canSetContext" class="d-flex gap-2 mt-3">
                    <input v-model="budget.setContext" type="checkbox" class="form-check-input" />
                    Request this context size from {{ server.server }}
                </label>
                <div v-if="budget.setContext" class="form-text">
                    May reload the model and increase memory use on the next chat. Server allocation limit:
                    {{ limits.maxContext.toLocaleString() }} tokens.
                </div>
                <div v-else class="form-text">
                    Context is for history planning only. The output limit is sent to {{ server?.server }}.
                </div>
            </div>
            <div v-else class="form-text">
                <template v-if="plannedSource === 'fallback'">
                    Context not known yet. It is read when the model is loaded or inspected.
                </template>
                <template v-else>
                    Plan for {{ planned.toLocaleString() }} tokens ({{ plannedSource }}). Keep server defaults.
                </template>
            </div>
        </template>

        <div class="form-text mt-3">
            Saving switches the active model. Your next message includes recent chat history.
        </div>

        <template #footer>
            <button type="button" class="btn btn-outline-secondary" @click="emit('close')">Cancel</button>
            <button type="submit" class="btn btn-primary" :disabled="!model">Save and select</button>
        </template>
    </BaseModal>
</template>

<style scoped>
/* Wide enough for either label, so the text beside it does not move. */
.check-btn {
    min-width: 8.5rem;
}

code {
    color: var(--text-primary);
}

/* Bootstrap's own colour for this is dark text on the dark dialog. */
.form-text {
    color: var(--text-secondary);
}

.inspection-card {
    color: var(--text-primary);
    background: var(--bg-primary);
    border: 1px solid var(--border-color);
}

.inspection-card dl {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.25rem;
}

.inspection-card dt {
    font-weight: normal;
}

.inspection-card dd {
    margin: 0;
    text-align: right;
}

/* The panel is taller than a laptop viewport with everything open, so the body
   scrolls between a fixed header and footer. */
:deep(.modal-dialog),
:deep(.modal-content) {
    max-height: calc(100dvh - 2rem);
}

:deep(.modal-body) {
    overflow-y: auto;
}
</style>
