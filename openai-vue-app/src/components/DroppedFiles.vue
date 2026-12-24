<script setup>
import { computed } from 'vue'

import BaseModal from '@/components/BaseModal.vue'
import { useRag } from '@/composables/useRag.js'
import { getEmbedder } from '@/utils/embedders.js'

// Asks what documents that were dropped on the app are for. Nothing is read, or sent to
// be embedded, before that.
const props = defineProps({
    files: { type: Array, required: true },
})

const emit = defineEmits(['close', 'context', 'embed'])

const { settings, busy, docName } = useRag()

const isOne = computed(() => props.files.length === 1)
const title = computed(() =>
    isOne.value ? `Add ${props.files[0].name}` : `Add ${props.files.length} documents`,
)
const privacy = computed(() => getEmbedder(settings.embeddingProvider).privacy)
</script>

<template>
    <BaseModal id="droppedFilesModal" :title="title" title-tag="h6" @close="emit('close')">
        <ul v-if="!isOne" class="names">
            <li v-for="(file, i) in files" :key="i">{{ file.name }}</li>
        </ul>
        <button type="button" class="choice" :disabled="!isOne" @click="emit('context', files[0])">
            <i class="bi bi-journal-text" aria-hidden="true"></i>
            <span>
                <strong>Use in this chat</strong>
                <small v-if="!isOne">A chat can have one file at a time.</small>
                <small v-else>
                    The file goes along with every question here. Best for a short one.
                    <template v-if="docName">It replaces {{ docName }}.</template>
                </small>
            </span>
        </button>
        <button type="button" class="choice" :disabled="busy" @click="emit('embed', files)">
            <i class="bi bi-file-earmark-arrow-up" aria-hidden="true"></i>
            <span>
                <strong>Index for searching</strong>
                <small v-if="busy">Wait until the files being indexed are done.</small>
                <small v-else>Every chat can search it, and gets the passages that match. {{ privacy }}</small>
            </span>
        </button>
        <template #footer>
            <button type="button" class="btn btn-outline-secondary" @click="emit('close')">Cancel</button>
        </template>
    </BaseModal>
</template>

<style scoped>
:deep(.modal-title) {
    overflow-wrap: anywhere;
}

.names {
    max-height: 7.5rem;
    margin: 0 0 1rem;
    padding-left: 1.25rem;
    overflow-y: auto;
    color: var(--text-secondary);
    font-size: 0.8rem;
    overflow-wrap: anywhere;
}

.choice {
    display: flex;
    gap: 12px;
    width: 100%;
    padding: 12px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-primary);
    color: var(--text-primary);
    text-align: left;
}

.choice + .choice {
    margin-top: 10px;
}

.choice i {
    font-size: 1.1rem;
}

.choice strong {
    display: block;
    font-size: 0.875rem;
    font-weight: 500;
}

.choice small {
    color: var(--text-secondary);
}

.choice:hover:not(:disabled),
.choice:focus-visible {
    border-color: var(--bg-bot);
    outline: none;
}

.choice:disabled strong {
    color: var(--text-muted);
}
</style>
