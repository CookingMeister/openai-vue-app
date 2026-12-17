<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import BaseModal from './BaseModal.vue'
import { useModels } from '../composables/useModels.js'

const emit = defineEmits(['close'])
const { provider, providers, currentModelKey, models, registry, listModels, savedBudget,
    applyConnection, cloudModels } = useModels()
const profile = ref(providers.value.some(p => p.id === provider.value) ? provider.value : 'local')
const selected = computed(() => providers.value.find(p => p.id === profile.value))
const local = computed(() => profile.value !== 'openai')
const limits = registry.ollamaLimits
const available = ref([])
const model = ref('')
const testing = ref(false)
const result = ref('')
const error = ref('')
const budget = ref({})
const custom = ref(false)
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

watch(profile, id => {
    result.value = error.value = ''
    const active = id === provider.value
    available.value = id === 'openai' ? cloudModels : active ? models.value : []
    model.value = active ? currentModelKey.value : id === 'openai' ? registry.defaultModelKey : ''
}, { immediate: true })

watch([profile, model], ([id, key]) => {
    const saved = key && local.value && savedBudget(id, key)
    custom.value = !!saved
    budget.value = saved ? { ...saved } : { contextWindow: 4096, defaultMax: 1024, setContext: false }
}, { immediate: true })

async function testConnection() {
    testing.value = true
    result.value = error.value = ''
    try {
        available.value = await listModels(profile.value, controller.signal)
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
                    @click="testConnection">{{ testing ? 'Testing…' : 'Test connection' }}</button>
            </div>
            <div v-if="error" role="alert" class="text-danger small">{{ error }}</div>
            <div v-else-if="result" role="status" class="small">{{ result }}</div>
            <div class="form-text">Configure trusted URLs in server/.env. Testing lists models without starting a chat.</div>
        </template>
        <label class="form-label mt-3" for="connection-model">Model</label>
        <input v-if="local" id="connection-model" v-model.trim="model" class="form-control" required
            list="connection-models" maxlength="256" pattern="\S+" placeholder="Type a model tag or test to list models" />
        <select v-else id="connection-model" v-model="model" class="form-select" required>
            <option v-for="m in available" :key="m.key" :value="m.key">{{ m.label }}</option>
        </select>
        <template v-if="local">
            <datalist id="connection-models">
                <option v-for="m in available" :key="m.key" :value="m.key" />
            </datalist>
            <div v-if="!limits" class="form-text">Restart the backend and reload to enable custom budgets.</div>
            <label v-else class="d-flex gap-2 mt-3">
                <input v-model="custom" type="checkbox" class="form-check-input" /> Custom token budget for this model
            </label>
            <div v-if="custom && limits" class="mt-2">
                <div class="row g-2">
                    <label class="col">Context window
                        <input v-model.number="budget.contextWindow" class="form-control" type="number" required
                            :min="limits.minContext" :max="limits.maxContext" />
                    </label>
                    <label class="col">Max output
                        <input v-model.number="budget.defaultMax" class="form-control" type="number" required min="1"
                            :max="Math.min(limits.maxOutput, budget.contextWindow - 1)" />
                    </label>
                </div>
                <div class="form-text">Server context limit: {{ limits.maxContext.toLocaleString() }} tokens.</div>
                <label class="d-flex gap-2 mt-3">
                    <input v-model="budget.setContext" type="checkbox" class="form-check-input" /> Request this context size from Ollama
                </label>
                <div class="form-text">{{ budget.setContext ? 'May reload the model and increase memory use on the next chat.' : 'Context is for history planning only. Output limit is sent to Ollama.' }}</div>
            </div>
            <div v-else class="form-text">Plan for 4,096 tokens with 1,024 reserved for output. Keep server defaults.</div>
        </template>
        <div class="form-text mt-3">Saving switches the active model. Your next message includes recent chat history.</div>
        <template #footer>
            <button type="button" class="btn btn-outline-secondary" @click="emit('close')">Cancel</button>
            <button type="submit" class="btn btn-primary" :disabled="testing || !model">Save and select</button>
        </template>
    </BaseModal>
</template>

<style scoped>
:deep(.modal-dialog) { max-height: calc(100dvh - 2rem); }
:deep(.modal-content) { max-height: calc(100dvh - 2rem); }
:deep(.modal-body) { overflow-y: auto; }
</style>
