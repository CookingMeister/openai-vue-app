import { computed, ref } from 'vue'

import { useModels } from '@/composables/useModels.js'

// A persona is a text for the system prompt with sampling settings, under a name. The
// server puts the app's own rules in front of it. Some are built in and come from the
// server; the user's own live in this browser. Each chat remembers its persona by id,
// so changing one changes every chat that uses it.

const PERSONAS_STORAGE_KEY = 'chatApp.personas'
const CHOICE_STORAGE_KEY = 'chatApp.persona'

export const DEFAULT_PERSONA_ID = 'default'

const { registry } = useModels()

const isPersona = (p) =>
    typeof p?.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.prompt === 'string' &&
    !!p.sampling &&
    typeof p.sampling === 'object'

const read = (key) => {
    try {
        return JSON.parse(localStorage.getItem(key))
    } catch {
        return null
    }
}

const write = (key, value) => {
    try {
        localStorage.setItem(key, JSON.stringify(value))
        return true
    } catch (err) {
        console.warn(`Failed to save ${key}:`, err)
        return false
    }
}

const readPersonas = () => {
    const stored = read(PERSONAS_STORAGE_KEY)
    return Array.isArray(stored) ? stored.filter(isPersona) : []
}

const saved = ref(readPersonas())

// The last one picked is what new chats start with. The chat on screen can have
// another, from when it was saved.
let lastChoice = read(CHOICE_STORAGE_KEY) ?? DEFAULT_PERSONA_ID
const activeId = ref(lastChoice)

// Another tab saved its own, which this one would otherwise overwrite.
globalThis.addEventListener?.('storage', (event) => {
    if (event.key === PERSONAS_STORAGE_KEY) saved.value = readPersonas()
})

const builtInPersonas = computed(() => registry.personas)
const personas = computed(() => [...builtInPersonas.value, ...saved.value])

// Default as well for a chat whose persona has been deleted.
const activePersona = computed(
    () => personas.value.find((p) => p.id === activeId.value) ?? personas.value[0],
)

// What the form holds, made fit to save and send: a cleared field is an empty string.
export const cleanPersona = ({ id, name, prompt, sampling }, limits) => {
    const settings = {}

    for (const { key, min, max, step } of limits.sampling) {
        const value = sampling[key]
        if (!Number.isFinite(value)) continue

        const inRange = Math.min(max, Math.max(min, value))
        settings[key] = step === 1 ? Math.round(inRange) : inRange
    }

    return {
        id,
        name: name.trim() || 'Untitled persona',
        prompt: prompt.trim().slice(0, limits.prompt),
        sampling: settings,
    }
}

export const usePersonas = () => {
    const choosePersona = (id) => {
        activeId.value = id
        lastChoice = id
        write(CHOICE_STORAGE_KEY, id)
    }

    // For a chat being opened, which is not a choice for the chats after it.
    const showPersona = (id = lastChoice) => {
        activeId.value = id
    }

    // Returns whether they will still be there next time.
    const savePersonas = (list) => {
        saved.value = list
        return write(PERSONAS_STORAGE_KEY, list)
    }

    // Keeps the ones that are here as they are. Returns how many were added.
    const addPersonas = (list) => {
        const known = new Set(personas.value.map((p) => p.id))
        const limits = registry.personaLimits
        const added = list
            .filter((p) => isPersona(p) && !known.has(p.id))
            .map((p) => (limits ? cleanPersona(p, limits) : p))

        if (added.length && !savePersonas([...saved.value, ...added])) {
            throw new Error('This browser could not store the personas.')
        }
        return added.length
    }

    return {
        personas,
        ownPersonas: saved,
        builtInPersonas,
        activePersona,
        choosePersona,
        showPersona,
        savePersonas,
        addPersonas,
    }
}

export default usePersonas
