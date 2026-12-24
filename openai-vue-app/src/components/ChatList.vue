<script setup>
import { computed, onBeforeUnmount, onMounted, ref, toRaw } from 'vue'

import { useConversations } from '@/composables/useConversations.js'
import { groupByDate, markWords, searchChats } from '@/utils/chatSearch.js'

// The saved chats: grouped by when they were last used, or those that match a search.
const props = defineProps({
    query: { type: String, default: '' },
})

// `open` carries the id of the chat, and of the message that was found.
const emit = defineEmits(['open', 'rename', 'export', 'delete'])

const { conversations, currentConversationId } = useConversations()

// Read again when the app is looked at, as "Today" may have passed since.
const now = ref(new Date())
const updateNow = () => { now.value = new Date() }
onMounted(() => document.addEventListener('visibilitychange', updateNow))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', updateNow))

const isSearching = computed(() => !!props.query.trim())

// The search reads every message, which is slow through Vue. A chat that changes gets
// another time or title, and those are followed.
const plainChats = () =>
    conversations.value.map((c) => (c.updatedAt || c.title) && toRaw(c)).filter(Boolean)

// More than anyone looks through, and drawing them all takes longer than finding them.
const MAX_RESULTS = 50

const found = computed(() => (isSearching.value ? searchChats(plainChats(), props.query) : []))

const groups = computed(() =>
    isSearching.value
        ? [{ label: '', results: found.value.slice(0, MAX_RESULTS) }]
        : groupByDate(conversations.value, now.value).map(({ label, chats }) => ({
              label,
              results: chats.map((chat) => ({ chat, messageId: null, excerpt: '' })),
          })),
)
const summary = computed(() => {
    const count = found.value.length
    if (!count) return 'No chat has these words.'
    if (count > MAX_RESULTS) return `${count.toLocaleString()} chats found, the latest ${MAX_RESULTS} shown`
    return `${count} chat${count === 1 ? '' : 's'} found`
})

defineExpose({
    openFirst: () => {
        const [first] = found.value
        if (first) emit('open', first.chat.id, first.messageId)
    },
})
</script>

<template>
    <div class="sidebar-list">
        <p v-if="!conversations.length" class="conversation-empty mb-0">No saved chats yet.</p>
        <p v-else-if="isSearching" class="conversation-empty mb-0" role="status">
            {{ summary }}
        </p>

        <section v-for="group in groups" :key="group.label" :aria-label="group.label || 'Search results'">
            <h2 v-if="group.label" class="group-label">{{ group.label }}</h2>
            <div v-for="{ chat, messageId, excerpt } in group.results" :key="chat.id"
                :class="['conversation-item', chat.id === currentConversationId ? 'active' : '']">
                <button class="conversation-main" type="button" @click="emit('open', chat.id, messageId)">
                    <span class="conversation-title">
                        <component :is="part.isMatch ? 'mark' : 'span'" v-for="(part, i) in markWords(chat.title, query)"
                            :key="i">{{ part.text }}</component>
                    </span>
                    <span v-if="excerpt" class="excerpt">
                        <component :is="part.isMatch ? 'mark' : 'span'" v-for="(part, i) in markWords(excerpt, query)"
                            :key="i">{{ part.text }}</component>
                    </span>
                </button>
                <div class="conversation-menu-wrap dropdown">
                    <button class="conversation-menu-btn" type="button" data-bs-toggle="dropdown"
                        data-bs-auto-close="true" aria-expanded="false" :aria-label="`Actions for ${chat.title}`">
                        <i class="bi bi-three-dots" aria-hidden="true"></i>
                    </button>
                    <ul class="dropdown-menu dropdown-menu-end shadow">
                        <li>
                            <button class="dropdown-item" type="button" @click="emit('rename', chat)">
                                <i class="bi bi-pencil me-2"></i>Rename
                            </button>
                        </li>
                        <li>
                            <button class="dropdown-item" type="button" @click="emit('export', chat)">
                                <i class="bi bi-filetype-md me-2"></i>Export as Markdown
                            </button>
                        </li>
                        <li>
                            <button class="dropdown-item dropdown-item-danger" type="button"
                                @click="emit('delete', chat)">
                                <i class="bi bi-trash me-2"></i>Delete
                            </button>
                        </li>
                    </ul>
                </div>
            </div>
        </section>
    </div>
</template>

<style scoped>
.group-label {
    margin: 14px 16px 4px;
    color: var(--text-muted);
    font-size: 0.72rem;
    font-weight: 500;
}

section:first-of-type .group-label {
    margin-top: 6px;
}

/* Two lines at most, so that several results fit. */
.excerpt {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    margin-top: 2px;
    color: var(--text-muted);
    font-size: 0.72rem;
    overflow-wrap: anywhere;
}

mark {
    padding: 0;
    border-radius: 2px;
    background: var(--bg-highlight);
    color: var(--text-primary);
}
</style>
