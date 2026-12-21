// What a persona may set: the text after the app's own rules, and how a local model picks its words.
// The client builds its form from this list, so there is no second copy to drift.

export const MAX_SYSTEM_PROMPT_CHARS = 100000

// The keys are the names that Ollama and Strata both use. OpenAI's reasoning models
// take none of them.
export const SAMPLING_SETTINGS = [
    {
        key: 'temperature',
        label: 'Temperature',
        min: 0,
        max: 2,
        step: 0.01,
        hint: 'Low is focused, high is varied. Near 2, often nonsense.',
    },
    {
        key: 'top_p',
        label: 'Top P',
        min: 0,
        max: 1,
        step: 0.01,
        hint: 'Keeps the likeliest words up to this total. 1 is off.',
    },
    {
        key: 'top_k',
        label: 'Top K',
        min: 0,
        max: 1000,
        step: 1,
        hint: 'Keeps this many of the likeliest words. 0 is off.',
    },
    {
        key: 'min_p',
        label: 'Min P',
        min: 0,
        max: 1,
        step: 0.01,
        hint: 'Drops words far less likely than the best one. 0 is off.',
    },
    {
        key: 'repeat_penalty',
        label: 'Repeat penalty',
        min: 0.5,
        max: 2,
        step: 0.01,
        hint: 'Above 1 discourages repetition. 1 is off.',
    },
]

const isAllowed = ({ min, max, step }, value) =>
    Number.isFinite(value) && value >= min && value <= max && (step !== 1 || Number.isInteger(value))

// Only the settings that were given, so the model's own defaults hold for the rest.
// Null when any of them is not one the form offers.
export const readSampling = (sampling = {}) => {
    if (sampling === null || typeof sampling !== 'object') return null

    const valid = Object.entries(sampling).every(([key, value]) => {
        const setting = SAMPLING_SETTINGS.find((s) => s.key === key)
        return setting && isAllowed(setting, value)
    })

    return valid ? { ...sampling } : null
}
