<script setup>
import { computed, nextTick, ref } from 'vue'

import BaseModal from '@/components/BaseModal.vue'
import { useConfirm } from '@/composables/useConfirm.js'
import { useModels } from '@/composables/useModels.js'
import { cleanPersona, usePersonas } from '@/composables/usePersonas.js'
import { useToasts } from '@/composables/useToasts.js'
import { estimateTokens } from '@/composables/useTokens.js'

// The user's own personas are drafts in here, and nothing is kept until Save. The
// built-in ones are only shown and copied.

// `use` carries the id of the persona to switch the chat to.
const emit = defineEmits(['close', 'use'])

const { registry } = useModels()
const { personas, builtInPersonas, activePersona, savePersonas } = usePersonas()
const { confirm } = useConfirm()
const { showToast } = useToasts()

const limits = registry.personaLimits

const toDraft = (persona) => ({ ...persona, sampling: { ...persona.sampling } })

const drafts = ref(personas.value.filter((p) => !builtInPersonas.value.includes(p)).map(toDraft))
const selectedId = ref(activePersona.value.id)
const nameInput = ref(null)

const builtIn = computed(() => builtInPersonas.value.find((p) => p.id === selectedId.value))
const draft = computed(() => drafts.value.find((p) => p.id === selectedId.value))
const isInUse = computed(() => selectedId.value === activePersona.value.id)
const promptTokens = computed(() => estimateTokens((draft.value ?? builtIn.value).prompt.trim()))

const cleaned = () => drafts.value.map((p) => cleanPersona(p, limits))
const before = JSON.stringify(cleaned())

const add = async (persona) => {
    // Not crypto.randomUUID(), which plain http on a home network does not have.
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

    drafts.value.push({ ...persona, id })
    selectedId.value = id

    await nextTick()
    nameInput.value?.select()
}

const addNew = () => add({ name: 'New persona', prompt: '', sampling: {} })

const duplicate = () => {
    const source = draft.value ?? builtIn.value
    return add({ ...toDraft(source), name: `${source.name} copy` })
}

const remove = () => {
    drafts.value = drafts.value.filter((p) => p.id !== selectedId.value)
    selectedId.value = builtInPersonas.value[0].id
}

// A click beside the dialog closes it too, which is easily done while selecting text.
const close = async () => {
    const isChanged = JSON.stringify(cleaned()) !== before

    if (
        isChanged &&
        !(await confirm('Your changes to the personas have not been saved.', {
            title: 'Discard changes',
            okText: 'Discard',
            cancelText: 'Keep editing',
            danger: true,
        }))
    ) {
        return
    }

    emit('close')
}

const save = ({ use }) => {
    if (!savePersonas(cleaned())) {
        showToast('This browser could not store the personas. They are gone once you reload.', {
            type: 'warning',
        })
    }
    if (use) emit('use', selectedId.value)
    emit('close')
}
</script>

<template>
    <BaseModal id="personasModal" title="Personas" icon="bi-person-badge" as="form" @close="close"
        @submit="save({ use: !isInUse })">
        <label class="form-label" for="persona-select">Persona</label>
        <select id="persona-select" v-model="selectedId" class="form-select">
            <optgroup label="Built in">
                <option v-for="p in builtInPersonas" :key="p.id" :value="p.id">{{ p.name }}</option>
            </optgroup>
            <optgroup v-if="drafts.length" label="Yours">
                <option v-for="p in drafts" :key="p.id" :value="p.id">{{ p.name.trim() || 'Untitled persona' }}</option>
            </optgroup>
        </select>
        <div class="d-flex gap-2 mt-2">
            <button type="button" class="btn btn-sm btn-outline-secondary icon-btn" @click="addNew">
                <i class="bi bi-plus-lg" aria-hidden="true"></i><span>New</span>
            </button>
            <button type="button" class="btn btn-sm btn-outline-secondary icon-btn" @click="duplicate">
                <i class="bi bi-copy" aria-hidden="true"></i><span>Duplicate</span>
            </button>
            <button v-if="draft" type="button" class="btn btn-sm btn-outline-secondary icon-btn delete-btn ms-auto" @click="remove">
                <i class="bi bi-trash3" aria-hidden="true"></i><span>Delete</span>
            </button>
        </div>

        <template v-if="draft">
            <label class="form-label mt-3" for="persona-name">Name</label>
            <input id="persona-name" ref="nameInput" v-model="draft.name" class="form-control" maxlength="60"
                autocomplete="off" />

            <label class="form-label mt-3" for="persona-prompt">Instructions</label>
            <textarea id="persona-prompt" v-model="draft.prompt" class="form-control prompt" rows="10"
                :maxlength="limits.prompt" spellcheck="false"></textarea>
        </template>
        <template v-else>
            <label class="form-label mt-3" for="persona-prompt">Instructions</label>
            <textarea id="persona-prompt" :value="builtIn.prompt" class="form-control prompt" rows="10"
                readonly></textarea>
        </template>

        <div class="form-text">
            <template v-if="builtIn">Built in. Duplicate it to make one you can change.</template>
            About {{ (promptTokens + registry.appRulesTokens).toLocaleString() }} tokens with every question,
            including the app's own rules.
        </div>
        <details class="form-text">
            <summary>Rules the app always adds</summary>
            <div class="prompt rules mt-1">{{ registry.appRules }}</div>
        </details>

        <template v-if="draft">
            <fieldset class="mt-3">
                <legend class="form-label">Sampling</legend>
                <div class="form-text mb-2">
                    For Ollama and Strata only. Leave a field empty to keep the model's own default.
                </div>
                <div class="row gy-2 gx-3">
                    <div v-for="s in limits.sampling" :key="s.key" class="col-6">
                        <label :for="`persona-${s.key}`" class="form-label">{{ s.label }}</label>
                        <input :id="`persona-${s.key}`" v-model.number="draft.sampling[s.key]" type="number"
                            class="form-control" placeholder="Default" :min="s.min" :max="s.max" :step="s.step" />
                        <div class="form-text">{{ s.hint }}</div>
                    </div>
                </div>
            </fieldset>
        </template>

        <template #footer>
            <button type="button" class="btn btn-outline-secondary" @click="close">Cancel</button>
            <button v-if="!isInUse" type="button" class="btn btn-outline-secondary"
                @click="$event.target.form.reportValidity() && save({ use: false })">
                Save
            </button>
            <button type="submit" class="btn btn-primary">{{ isInUse ? 'Save' : 'Save and use' }}</button>
        </template>
    </BaseModal>
</template>

<style scoped>
.form-label {
    font-size: 0.875rem;
}

/* Bootstrap's own colour for this is dark text on the dark dialog. */
.form-text {
    color: var(--text-secondary);
}

.rules {
    white-space: pre-wrap;
}

.icon-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    height: 2rem;
}

/* Centres the capitals. The line they are in has uneven space above and below, which
   rounds to a visible pixel. */
.icon-btn span {
    text-box: trim-both cap alphabetic;
}

/* Drops the icon font's own baseline offset, which leaves it higher than the text. */
.icon-btn i {
    display: flex;
}

.delete-btn {
    color: var(--text-danger);
}

.prompt {
    font-family: var(--bs-font-monospace);
    font-size: 0.8rem;
}

/* Taller than a laptop viewport, so the body scrolls between a fixed header and
   footer. */
:deep(.modal-dialog),
:deep(.modal-content) {
    max-height: calc(100dvh - 2rem);
}

:deep(.modal-body) {
    overflow-y: auto;
}
</style>
