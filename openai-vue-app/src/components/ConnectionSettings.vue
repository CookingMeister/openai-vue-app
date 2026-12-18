<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import BaseModal from './BaseModal.vue'
import { useModels, withDetails } from '../composables/useModels.js'

const emit = defineEmits(['close'])
const { provider, providers, currentModelKey, models, registry, listModels, savedBudget,
    applyConnection, cloudModels } = useModels()
const profile = ref(providers.value.some(p => p.id === provider.value) ? provider.value : 'local')
const selected = computed(() => providers.value.find(p => p.id === profile.value))
const local = computed(() => profile.value !== 'openai')
const limits = registry.ollamaLimits
const available = ref([])
const model = ref('')
const info = computed(() => available.value.find(m => m.key === model.value))
const planned = computed(() => info.value?.contextWindow ?? 4096)
const testing = ref(false)
const inspecting = ref(false)
const inspectionError = ref('')
const inspectedAt = ref('')
const result = ref('')
const error = ref('')
const budget = ref({})
const custom = ref(false)
const planningLimit = limits?.maxPlanningContext ?? limits?.maxContext
const suggestedOutput = computed(() => Math.min(16384, limits?.maxOutput ?? 16384,
    Math.floor(budget.value.contextWindow / 4)))
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

watch(profile, id => {
    result.value = error.value = ''
    const active = id === provider.value
    available.value = id === 'openai' ? cloudModels : active ? models.value : []
    model.value = active ? currentModelKey.value : id === 'openai' ? registry.defaultModelKey : ''
}, { immediate: true })

watch([profile, model], ([id, key]) => {
    inspectionError.value = inspectedAt.value = ''
    const saved = key && local.value && savedBudget(id, key)
    custom.value = !!saved
    budget.value = saved ? { ...saved } : { contextWindow: 4096, defaultMax: 1024, setContext: false }
}, { immediate: true })

watch([profile, model, planned, custom], () => {
    if (!custom.value && limits) {
        budget.value.contextWindow = Math.min(planningLimit, Math.max(limits.minContext, planned.value))
        budget.value.defaultMax = suggestedOutput.value
    }
}, { immediate: true })

async function inspect() {
    const key = model.value
    inspecting.value = testing.value = true
    inspectionError.value = inspectedAt.value = error.value = ''
    try {
        const response = await fetch(`/api/models/${encodeURIComponent(profile.value)}/inspect`, {
            method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: key }),
        })
        const data = await response.json().catch(() => null)
        if (response.status === 404 && !data) throw new Error('Inspection route not found. Restart the Node backend and reload the app.')
        if (!response.ok || !data) throw new Error(data?.error || `Inspection failed (HTTP ${response.status})`)
        const row = withDetails(info.value ?? { key, id: key, label: key }, data)
        available.value = [row, ...available.value.filter(m => m.key !== key)]
        inspectedAt.value = new Date().toLocaleTimeString()
    } catch (err) {
        inspectionError.value = err.message
    } finally {
        inspecting.value = testing.value = false
    }
}

async function testConnection() {
    testing.value = true
    result.value = error.value = ''
    try {
        const list = await listModels(profile.value, controller.signal)
        const details = info.value?.details
        available.value = list.map(m => m.key === model.value && details ? withDetails(m, details) : m)
        result.value = `Connected · ${available.value.length} models installed`
    } catch (err) {
        error.value = err.message
    } finally {
        testing.value = false
    }
}

function save() {
    if (testing.value || !model.value) return
    applyConnection(profile.value, model.value, available.value, local.value && custom.value ? budget.value : null)
    emit('close')
}
</script>

<template>
    <BaseModal id="connectionsModal" title="Connections" icon="bi-plug" as="form" @close="emit('close')" @submit="save">
        <label class="form-label" for="connection-profile">Provider</label>
        <select id="connection-profile" v-model="profile" class="form-select" :disabled="testing">
            <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.label }}</option>
        </select>
        <template v-if="local">
            <div class="d-flex align-items-center gap-2 my-2">
                <code class="text-break flex-grow-1">{{ selected?.origin }}</code>
                <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" :disabled="testing"
                    @click="testConnection">{{ testing && !inspecting ? 'Testing…' : 'Test connection' }}</button>
            </div>
            <div v-if="error" role="alert" class="text-danger small">{{ error }}</div>
            <div v-else-if="result" role="status" class="small">{{ result }}</div>
            <div class="form-text">Configure trusted URLs in server/.env. Testing lists models without starting a chat.</div>
        </template>
        <label class="form-label mt-3" for="connection-model">Model</label>
        <input v-if="local" id="connection-model" v-model.trim="model" class="form-control" required
            list="connection-models" :disabled="testing" maxlength="256" pattern="\S+" placeholder="Type a model tag or test to list models" />
        <select v-else id="connection-model" v-model="model" class="form-select" required>
            <option v-for="m in available" :key="m.key" :value="m.key">{{ m.label }}</option>
        </select>
        <template v-if="local">
            <datalist id="connection-models">
                <option v-for="m in available" :key="m.key" :value="m.key" />
            </datalist>
            <div class="d-flex align-items-center gap-2 mt-2">
                <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="testing || !model"
                    @click="inspect" aria-controls="inspection-result">{{ inspecting ? 'Inspecting…' : 'Inspect model' }}</button>
                <small v-if="info?.loaded != null">{{ info.loaded ? 'Loaded' : 'Not loaded' }}</small>
                <small v-if="info?.runtimeContext">Runtime: {{ info.runtimeContext.toLocaleString() }}</small>
            </div>
            <div id="inspection-result" aria-live="polite">
                <div v-if="inspecting" class="mt-2 small">Reading metadata for {{ model }}…</div>
                <div v-else-if="inspectionError" class="alert alert-danger small mt-2 mb-0" role="alert">{{ inspectionError }}</div>
                <section v-else-if="info?.details" class="inspection-card rounded p-3 mt-2 small">
                    <strong class="text-break">{{ inspectedAt ? `Inspected at ${inspectedAt}` : 'Model details' }} · {{ model }}</strong>
                    <dl class="mt-2 mb-0">
                        <dt>Model maximum</dt><dd>{{ info.details.maxContext?.toLocaleString() ?? 'Unknown' }}</dd>
                        <dt>Configured context</dt><dd>{{ info.details.configuredContext?.toLocaleString() ?? 'Not specified' }}</dd>
                        <dt>Thinking</dt><dd>{{ info.details.thinking == null ? 'Unknown' : info.details.thinking ? 'Supported' : 'Not advertised' }}</dd>
                    </dl>
                    <div v-if="inspectedAt" class="mt-2">Save and select to update the model menu.</div>
                </section>
            </div>
            <div v-if="!limits" class="form-text">Restart the backend and reload to enable custom budgets.</div>
            <label v-else class="d-flex gap-2 mt-3">
                <input v-model="custom" type="checkbox" class="form-check-input" /> Custom token budget for this model
            </label>
            <div v-if="custom && limits" class="mt-2">
                <div class="row g-2">
                    <label class="col">Context window
                        <input v-model.number="budget.contextWindow" class="form-control" type="number" required
                            :min="limits.minContext" :max="budget.setContext ? limits.maxContext : planningLimit" />
                    </label>
                    <label class="col">Max output
                        <input v-model.number="budget.defaultMax" class="form-control" type="number" required min="1"
                            :max="Math.min(limits.maxOutput, budget.contextWindow - 1)" />
                    </label>
                </div>
                <div class="small mt-2">Max output includes thinking and answer tokens.</div>
                <button v-if="suggestedOutput > budget.defaultMax" type="button" class="btn btn-sm btn-outline-secondary mt-2"
                    @click="budget.defaultMax = suggestedOutput">Raise max output to {{ suggestedOutput.toLocaleString() }}</button>
                <div v-if="budget.setContext" class="form-text">Server allocation limit: {{ limits.maxContext.toLocaleString() }} tokens.</div>
                <label class="d-flex gap-2 mt-3">
                    <input v-model="budget.setContext" type="checkbox" class="form-check-input" /> Request this context size from Ollama
                </label>
                <div class="form-text">{{ budget.setContext ? 'May reload the model and increase memory use on the next chat.' : 'Context is for history planning only. Output limit is sent to Ollama.' }}</div>
            </div>
            <div v-else class="form-text">Plan for {{ planned.toLocaleString() }} tokens ({{ info?.runtimeContext ? 'runtime' : info?.details?.configuredContext ? 'configured' : 'fallback' }}). Keep server defaults.</div>
        </template>
        <div class="form-text mt-3">Saving switches the active model. Your next message includes recent chat history.</div>
        <template #footer>
            <button type="button" class="btn btn-outline-secondary" @click="emit('close')">Cancel</button>
            <button type="submit" class="btn btn-primary" :disabled="testing || !model">Save and select</button>
        </template>
    </BaseModal>
</template>

<style scoped>
.inspection-card {
    color: var(--text-primary);
    background: var(--bg-primary);
    border: 1px solid var(--border-color);
}
.inspection-card dl { display: grid; grid-template-columns: 1fr auto; gap: 0.25rem; }
.inspection-card dt { font-weight: normal; }
.inspection-card dd { text-align: right; margin: 0; }
:deep(.modal-dialog) { max-height: calc(100dvh - 2rem); }
:deep(.modal-content) { max-height: calc(100dvh - 2rem); }
:deep(.modal-body) { overflow-y: auto; }
</style>
