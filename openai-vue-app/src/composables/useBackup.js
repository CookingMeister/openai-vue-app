import { ref } from 'vue'

import { tellOtherTabs, useConversations } from '@/composables/useConversations.js'
import { usePersonas } from '@/composables/usePersonas.js'
import { readBackup, writeBackup } from '@/utils/backupFile.js'
import {
    addMissing,
    FILE_STORE,
    getAllConversations,
    getChatFile,
    getConversation,
    getIds,
    getImage,
    IMAGE_STORE,
    keepStorage,
    updateConversation,
} from '@/utils/db.js'
import { mergeTrees } from '@/utils/messageTree.js'

// Saves the chats, their images and attached files and the user's personas to a file,
// and adds what is in such a file to what is here.

const LAST_BACKUP_KEY = 'chatApp.lastBackup'

const readLastBackup = () => {
    try {
        return Number(localStorage.getItem(LAST_BACKUP_KEY)) || null
    } catch {
        return null
    }
}

const lastBackup = ref(readLastBackup())

export const useBackup = () => {
    const { loadConversations } = useConversations()
    const { ownPersonas, addPersonas } = usePersonas()

    // `onProgress` gets the number of images done, and of all of them.
    const makeBackup = async (onProgress) => {
        const chats = await getAllConversations()
        const chatIds = new Set(chats.map((c) => c.id))
        const imageIds = await getIds(IMAGE_STORE)
        const fileIds = (await getIds(FILE_STORE)).filter((id) => chatIds.has(id))
        const personas = ownPersonas.value

        const records = async function* () {
            for (const [i, id] of imageIds.entries()) {
                onProgress?.(i, imageIds.length)
                const image = await getImage(id)
                // Left behind by a chat that is gone, or deleted in the meantime.
                if (image?.blob && chatIds.has(image.conversationId)) yield { ...image, type: 'image' }
            }
            for (const id of fileIds) {
                const file = await getChatFile(id)
                if (file) yield { ...file, type: 'file' }
            }
            for (const persona of personas) yield { ...persona, type: 'persona' }
            for (const chat of chats) yield { ...chat, type: 'chat' }
        }

        return writeBackup(records(), { createdAt: Date.now() })
    }

    const noteBackup = () => {
        lastBackup.value = Date.now()
        try {
            localStorage.setItem(LAST_BACKUP_KEY, String(lastBackup.value))
        } catch (err) {
            console.warn('Could not remember the time of the backup:', err)
        }
    }

    // Reads the whole file and changes nothing. Resolves with what is in it.
    const inspectBackup = async (file) => {
        const found = { createdAt: null, chat: 0, image: 0, file: 0, persona: 0, unusable: 0 }

        for await (const record of readBackup(file)) {
            if (record.type === 'backup') {
                found.createdAt = Number.isFinite(record.createdAt) ? record.createdAt : null
            } else {
                found[record.type] += 1
            }
        }

        return found
    }

    // A chat that is here keeps its title, its persona and its place, and gets the messages
    // it does not have.
    const restoreChat = async (chat) => {
        let outcome = 'same'

        await updateConversation(chat.id, (stored) => {
            if (!stored) {
                outcome = 'added'
                return chat
            }
            if (!stored.tree) return null

            const { tree, changed } = mergeTrees(stored.tree, chat.tree, new Set())
            if (!changed) return null

            outcome = 'completed'
            return { ...stored, tree }
        })

        return outcome
    }

    // Images come first in the file, so a chat never appears without them. Doing it again
    // after a failure goes on where it stopped, as nothing is added twice.
    const restoreBackup = async (file, onProgress) => {
        const done = { added: 0, completed: 0, same: 0, image: 0, persona: 0 }
        const changed = []
        const personas = []
        let images = 0

        try {
            for await (const { type, ...record } of readBackup(file)) {
                if (type === 'image') {
                    onProgress?.((images += 1))
                    if (await addMissing(IMAGE_STORE, record.id, record)) done.image += 1
                } else if (type === 'file') {
                    // Not to a chat that is here, where it may have been removed on purpose:
                    // it would go along with every question again.
                    if (!(await getConversation(record.conversationId))) {
                        await addMissing(FILE_STORE, record.conversationId, record)
                    }
                } else if (type === 'persona') {
                    personas.push(record)
                } else if (type === 'chat') {
                    const outcome = await restoreChat(record)
                    done[outcome] += 1
                    if (outcome !== 'same') changed.push(record.id)
                }
            }
            done.persona = addPersonas(personas)
        } catch (err) {
            if (err?.name !== 'QuotaExceededError') throw err
            throw new Error('This browser has no room for all of it. Free some disk space and restore again.')
        } finally {
            await loadConversations()
            changed.forEach(tellOtherTabs)
        }

        keepStorage()
        return done
    }

    return { lastBackup, makeBackup, noteBackup, inspectBackup, restoreBackup }
}

export default useBackup
