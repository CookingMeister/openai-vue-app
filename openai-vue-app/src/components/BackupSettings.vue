<script setup>
import { computed, ref } from 'vue'

import BaseModal from '@/components/BaseModal.vue'
import { useBackup } from '@/composables/useBackup.js'
import { useConversations } from '@/composables/useConversations.js'
import { usePersonas } from '@/composables/usePersonas.js'
import { clickDownloadLink } from '@/utils/image.js'

const emit = defineEmits(['close', 'restored'])

const { conversations } = useConversations()
const { ownPersonas } = usePersonas()
const { lastBackup, makeBackup, noteBackup, inspectBackup, restoreBackup } = useBackup()

const working = ref('')
const error = ref('')
const result = ref('')
const input = ref(null)
const file = ref(null)
const found = ref(null)

const isEmpty = computed(() => !conversations.value.length && !ownPersonas.value.length)

const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const list = (parts) => new Intl.ListFormat('en').format(parts)
const formatTime = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

const contents = computed(() => {
    const { chat, image, file: files, persona } = found.value
    return list([
        count(chat, 'chat'),
        ...(image ? [count(image, 'image')] : []),
        ...(files ? [count(files, 'attached file')] : []),
        ...(persona ? [count(persona, 'persona')] : []),
    ])
})

// One thing at a time, which has to end before the dialog can close.
const run = async (label, task) => {
    working.value = label
    error.value = ''
    result.value = ''

    try {
        await task()
    } catch (err) {
        console.warn('Backup:', err)
        error.value = err.message
    } finally {
        working.value = ''
    }
}

const close = () => {
    if (!working.value) emit('close')
}

const save = () =>
    run('Saving…', async () => {
        const blob = await makeBackup((done, all) => {
            working.value = `Saving… image ${done + 1} of ${all}`
        })
        const now = new Date()
        const time = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
        const url = URL.createObjectURL(blob)

        clickDownloadLink(url, `vue-ai-app-backup-${time.replace('T', '-').replace(':', '')}.jsonl.gz`)
        // Not at once: the browser may still have to start reading it.
        setTimeout(() => URL.revokeObjectURL(url), 60000)

        noteBackup()
        result.value = 'Saved to your downloads.'
    })

const choose = (event) => {
    const [chosen] = event.target.files
    event.target.value = '' // let the same file be chosen again
    if (!chosen) return

    file.value = chosen
    found.value = null
    run('Checking the file…', async () => {
        found.value = await inspectBackup(chosen)
    })
}

const restore = () =>
    run('Restoring…', async () => {
        try {
            const done = await restoreBackup(file.value, (n) => {
                working.value = `Restoring… image ${n} of ${found.value.image}`
            })
            const added = [
                ...(done.added ? [count(done.added, 'chat')] : []),
                ...(done.image ? [count(done.image, 'image')] : []),
                ...(done.persona ? [count(done.persona, 'persona')] : []),
            ]
            const completed = done.completed
                ? ` ${count(done.completed, 'chat')} got back missing messages.`
                : ''

            found.value = null
            result.value =
                added.length || completed
                    ? `${added.length ? `Added ${list(added)}.` : ''}${completed}`.trim()
                    : 'Everything in this backup was already here.'
        } finally {
            // Also after a failure, as part of it can have arrived.
            emit('restored')
        }
    })
</script>

<template>
    <BaseModal id="backupModal" title="Backup and restore" icon="bi-archive" @close="close">
        <h6>Save</h6>
        <p>
            All your chats with their images and attached files, and your personas, in one file. Anyone who has
            the file can read them.
        </p>
        <div class="d-flex align-items-center flex-wrap gap-3">
            <button type="button" class="btn btn-primary" :disabled="!!working || isEmpty" @click="save">
                Save a backup
            </button>
            <small>{{ lastBackup ? `Last saved ${formatTime(lastBackup)}` : 'Not saved in this browser yet' }}</small>
        </div>
        <p class="form-text mb-0">Not in it: files added for embeddings, and settings.</p>

        <hr />

        <h6>Restore</h6>
        <p>
            Adds what is in a backup to what is here. Nothing here is replaced or removed. Chats and messages you
            have deleted since the backup come back.
        </p>
        <input ref="input" type="file" class="d-none" accept=".gz,.jsonl" aria-label="Backup file" @change="choose" />
        <button type="button" class="btn btn-outline-secondary" :disabled="!!working" @click="input.click()">
            Choose a backup
        </button>

        <div v-if="found && !working" class="found rounded p-3 mt-3">
            <div class="text-break">{{ file.name }}</div>
            <div>{{ contents }}<template v-if="found.createdAt">, saved {{ formatTime(found.createdAt) }}</template></div>
            <div v-if="found.unusable" class="text-warning">
                {{ count(found.unusable, 'entry', 'entries') }} cannot be read and will be left out.
            </div>
            <button type="button" class="btn btn-primary mt-3" @click="restore">Restore</button>
        </div>

        <p v-if="working" role="status" class="mt-3 mb-0">{{ working }}</p>
        <p v-else-if="error" role="alert" class="mt-3 mb-0 text-danger">{{ error }}</p>
        <p v-else-if="result" role="status" class="result mt-3 mb-0">{{ result }}</p>

        <template #footer>
            <button type="button" class="btn btn-outline-secondary" :disabled="!!working" @click="close">Close</button>
        </template>
    </BaseModal>
</template>

<style scoped>
h6 {
    font-size: 0.95rem;
}

p,
small,
.found {
    font-size: 0.875rem;
}

/* Bootstrap's own colour for this is dark text on the dark dialog. */
.form-text,
small {
    color: var(--text-secondary);
}

.found {
    background: var(--bg-primary);
    border: 1px solid var(--border-color);
}

.result {
    color: var(--text-success);
}

:deep(.modal-dialog),
:deep(.modal-content) {
    max-height: calc(100dvh - 2rem);
}

:deep(.modal-body) {
    overflow-y: auto;
}
</style>
