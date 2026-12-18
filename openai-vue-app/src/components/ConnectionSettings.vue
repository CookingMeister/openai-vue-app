<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import BaseModal from '@/components/BaseModal.vue'
import { FALLBACK_CONTEXT, useModels, withDetails } from '@/composables/useModels.js'

// Everything here is a draft. Testing and inspecting read from the server, but
// the model in use does not change until Save.

const SUGGESTED_MAX_OUTPUT = 16384

const emit = defineEmits(['close'])

const {
    provider,
    providers,
    currentModelKey,
    models,
    registry,
    cloudModels,
    listModels,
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

const isOllama = computed(() => profile.value !== 'openai')
const origin = computed(() => providers.value.find((p) => p.id === profile.value)?.origin)
const info = computed(() => available.value.find((m) => m.key === model.value))

const planned = computed(() => info.value?.contextWindow ?? FALLBACK_CONTEXT)
const plannedSource = computed(() => {
    if (info.value?.runtimeContext) return 'runtime'
    return info.value?.details?.configuredContext ? 'configured' : 'fallback'
})

const suggestedOutput = computed(() =>
    Math.min(
        SUGGESTED_MAX_OUTPUT,
        limits?.maxOutput ?? SUGGESTED_MAX_OUTPUT,
        Math.floor(budget.value.contextWindow / 4),
    ),
)

// --- Server checks ---

const testing = ref(false)
const testResult = ref('')
const testError = ref('')

const inspecting = ref(false)
const inspectedAt = ref('')
const inspectionError = ref('')

const checking = computed(() => testing.value || inspecting.value)

const thinkingLabel = computed(() => {
    const thinking = info.value?.details?.thinking
    if (thinking == null) return 'Unknown'
    return thinking ? 'Supported' : 'Not advertised'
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

        const saved = isOllama.value && key ? savedBudget(id, key) : null
        custom.value = !!saved
        budget.value = saved
            ? { ...saved }
            : { contextWindow: FALLBACK_CONTEXT, defaultMax: 1024, setContext: false }
    },
    { immediate: true },
)

// Until a custom budget is switched on, the draft follows the detected context,
// so ticking the box starts from sensible numbers.
watch(
    [profile, model, planned, custom],
    () => {
        if (custom.value || !limits) return

        budget.value.contextWindow = Math.min(
            limits.maxPlanningContext,
            Math.max(limits.minContext, planned.value),
        )
        budget.value.defaultMax = suggestedOutput.value
    },
    { immediate: true },
)

const testConnection = async () => {
    testing.value = true
    testResult.value = ''
    testError.value = ''

    try {
        const list = await listModels(profile.value, controller.signal)
        const details = info.value?.details

        available.value = list.map((m) =>
            m.key === model.value && details ? withDetails(m, details) : m,
        )
        testResult.value = `Connected · ${list.length} model${list.length === 1 ? '' : 's'} installed`
    } catch (err) {
        testError.value = err.message
    } finally {
        testing.value = false
    }
}

const fetchDetails = async (id, key) => {
    const res = await fetch(`/api/models/${encodeURIComponent(id)}/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: key }),
        signal: controller.signal,
    })
    const data = await res.json().catch(() => null)

    if (!res.ok || !data) throw new Error(data?.error || `Inspection failed (HTTP ${res.status})`)

    return data
}

const inspect = async () => {
    const key = model.value

    inspecting.value = true
    inspectedAt.value = ''
    inspectionError.value = ''

    try {
        const details = await fetchDetails(profile.value, key)
        const row = withDetails(info.value ?? { key, id: key, label: key }, details)

        available.value = [row, ...available.value.filter((m) => m.key !== key)]
        inspectedAt.value = new Date().toLocaleTimeString()
    } catch (err) {
        inspectionError.value = err.message
    } finally {
        inspecting.value = false
    }
}

const save = () => {
    if (checking.value || !model.value) return

    applyConnection(
        profile.value,
        model.value,
        available.value,
        isOllama.value && custom.value ? budget.value : null,
    )
    emit('close')
}
</script>

<template>
    <BaseModal id="connectionsModal" title="Connections" icon="bi-plug" as="form" @close="emit('close')"
        @submit="save">
        <label class="form-label" for="connection-profile">Provider</label>
        <select id="connection-profile" v-model="profile" class="form-select" :disabled="checking">
            <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.label }}</option>
        </select>

        <template v-if="isOllama">
            <div class="d-flex align-items-center gap-2 my-2">
                <code class="text-break flex-grow-1">{{ origin }}</code>
                <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" :disabled="checking"
                    @click="testConnection">
                    {{ testing ? 'Testing…' : 'Test connection' }}
                </button>
            </div>
            <div v-if="testError" role="alert" class="text-danger small">{{ testError }}</div>
            <div v-else-if="testResult" role="status" class="small">{{ testResult }}</div>
            <div class="form-text">
                Configure trusted URLs in server/.env. Testing lists models without starting a chat.
            </div>
        </template>

        <label class="form-label mt-3" for="connection-model">Model</label>
        <input v-if="isOllama" id="connection-model" v-model.trim="model" class="form-control" required
            list="connection-models" :disabled="checking" maxlength="256" pattern="\S+"
            placeholder="Type a model tag or test to list models" />
        <select v-else id="connection-model" v-model="model" class="form-select" required>
            <option v-for="m in available" :key="m.key" :value="m.key">{{ m.label }}</option>
        </select>

        <template v-if="isOllama">
            <datalist id="connection-models">
                <option v-for="m in available" :key="m.key" :value="m.key" />
            </datalist>

            <div class="d-flex align-items-center gap-2 mt-2">
                <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="checking || !model"
                    aria-controls="inspection-result" @click="inspect">
                    {{ inspecting ? 'Inspecting…' : 'Inspect model' }}
                </button>
                <small v-if="info?.loaded != null">{{ info.loaded ? 'Loaded' : 'Not loaded' }}</small>
                <small v-if="info?.runtimeContext">Runtime: {{ info.runtimeContext.toLocaleString() }}</small>
            </div>

            <div id="inspection-result" aria-live="polite">
                <div v-if="inspecting" class="mt-2 small">Reading metadata for {{ model }}…</div>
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
                        <dd>{{ thinkingLabel }}</dd>
                    </dl>
                    <div v-if="inspectedAt" class="mt-2">Save and select to update the model menu.</div>
                </section>
            </div>

            <div v-if="!limits" class="form-text">Restart the backend and reload to enable custom budgets.</div>
            <label v-else class="d-flex gap-2 mt-3">
                <input v-model="custom" type="checkbox" class="form-check-input" />
                Custom token budget for this model
            </label>

            <div v-if="custom && limits" class="mt-2">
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
                            min="1" :max="Math.min(limits.maxOutput, budget.contextWindow - 1)" />
                    </label>
                </div>
                <div class="form-text">Max output includes thinking and answer tokens.</div>
                <button v-if="suggestedOutput > budget.defaultMax" type="button"
                    class="btn btn-sm btn-outline-secondary mt-2" @click="budget.defaultMax = suggestedOutput">
                    Raise max output to {{ suggestedOutput.toLocaleString() }}
                </button>

                <label class="d-flex gap-2 mt-3">
                    <input v-model="budget.setContext" type="checkbox" class="form-check-input" />
                    Request this context size from Ollama
                </label>
                <div v-if="budget.setContext" class="form-text">
                    May reload the model and increase memory use on the next chat. Server allocation limit:
                    {{ limits.maxContext.toLocaleString() }} tokens.
                </div>
                <div v-else class="form-text">
                    Context is for history planning only. The output limit is sent to Ollama.
                </div>
            </div>
            <div v-else class="form-text">
                Plan for {{ planned.toLocaleString() }} tokens ({{ plannedSource }}). Keep server defaults.
            </div>
        </template>

        <div class="form-text mt-3">
            Saving switches the active model. Your next message includes recent chat history.
        </div>

        <template #footer>
            <button type="button" class="btn btn-outline-secondary" @click="emit('close')">Cancel</button>
            <button type="submit" class="btn btn-primary" :disabled="checking || !model">Save and select</button>
        </template>
    </BaseModal>
</template>

<style scoped>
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
