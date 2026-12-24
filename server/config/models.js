// Model registry.
//
// `tokenField` is the request key the Responses API expects for the output
// cap, and `defaultMax` is the value sent under it on every request. The client
// also reserves `defaultMax` out of the window when budgeting history.
// `contextWindow` is the total window the model advertises and is what
// history budgeting measures against -- it is NOT what we actually send. See
// historyTokenCap below.

export const REASONING_LABELS = {
    none: 'None',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'X High',
    max: 'Max',
}

export const REASONING_OPTIONS = {
    standard: ['none', 'low', 'medium', 'high'],
    extended: ['none', 'low', 'medium', 'high', 'xhigh'],
    maximum: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    // GPT-6.2 and 6.3: the API rejects effort 'none'. GPT-6.3 Astra's page lists
    // these five; for 6.2 they are assumed to match it.
    maximumNoNone: ['low', 'medium', 'high', 'xhigh', 'max'],
}

export const MODELS = {
    '5.1': {
        id: 'gpt-5.1',
        label: 'GPT - 5.1',
        order: 1,
        tokenField: 'max_output_tokens',
        defaultMax: 32768,
        contextWindow: 400000,
        reasoningOptions: REASONING_OPTIONS.standard,
        defaultReasoning: 'medium',
    },
    '5.2': {
        id: 'gpt-5.2',
        label: 'GPT - 5.2',
        order: 2,
        tokenField: 'max_output_tokens',
        defaultMax: 32768,
        contextWindow: 400000,
        reasoningOptions: REASONING_OPTIONS.extended,
        defaultReasoning: 'medium',
    },
    '5.4': {
        id: 'gpt-5.4-2026-03-05',
        label: 'GPT - 5.4',
        order: 3,
        tokenField: 'max_output_tokens',
        defaultMax: 64000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.extended,
        defaultReasoning: 'medium',
    },
    '5.4-mini': {
        id: 'gpt-5.4-mini',
        label: 'GPT - 5.4 mini',
        order: 4,
        tokenField: 'max_output_tokens',
        defaultMax: 64000,
        contextWindow: 400000,
        reasoningOptions: REASONING_OPTIONS.extended,
        defaultReasoning: 'medium',
    },
    '5.4-nano': {
        id: 'gpt-5.4-nano-2026-03-17',
        label: 'GPT - 5.4 nano',
        order: 5,
        tokenField: 'max_output_tokens',
        defaultMax: 32768,
        contextWindow: 400000,
        reasoningOptions: REASONING_OPTIONS.extended,
        defaultReasoning: 'low',
    },
    '5.5': {
        id: 'gpt-5.5',
        label: 'GPT - 5.5',
        order: 6,
        tokenField: 'max_output_tokens',
        defaultMax: 64000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.extended,
        defaultReasoning: 'medium',
    },
    '5.6-sol': {
        id: 'gpt-5.6-sol',
        label: 'GPT - 5.6 Sol',
        order: 7,
        tokenField: 'max_output_tokens',
        defaultMax: 64000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '5.6-terra': {
        id: 'gpt-5.6-terra',
        label: 'GPT - 5.6 Terra',
        order: 8,
        tokenField: 'max_output_tokens',
        defaultMax: 64000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '5.6-luna': {
        id: 'gpt-5.6-luna',
        label: 'GPT - 5.6 Luna',
        order: 9,
        tokenField: 'max_output_tokens',
        defaultMax: 64000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '6-astra': {
        id: 'gpt-6-astra',
        label: 'GPT - 6 Astra',
        order: 10,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '6-sol': {
        id: 'gpt-6-sol',
        label: 'GPT - 6 Sol',
        order: 11,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '6-luna': {
        id: 'gpt-6-luna',
        label: 'GPT - 6 Luna',
        order: 12,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '6.1-sol': {
        id: 'gpt-6.1-sol',
        label: 'GPT - 6.1 Sol',
        order: 13,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '6.1-terra': {
        id: 'gpt-6.1-terra',
        label: 'GPT - 6.1 Terra',
        order: 14,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximum,
        defaultReasoning: 'medium',
    },
    '6.2-astra': {
        id: 'gpt-6.2-astra',
        label: 'GPT - 6.2 Astra',
        order: 15,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximumNoNone,
        defaultReasoning: 'medium',
    },
    '6.2-sol': {
        id: 'gpt-6.2-sol',
        label: 'GPT - 6.2 Sol',
        order: 16,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximumNoNone,
        defaultReasoning: 'medium',
    },
    // Up to 922,000 of the 1,050,000 tokens can be input.
    '6.3-astra': {
        id: 'gpt-6.3-astra',
        label: 'GPT - 6.3 Astra',
        order: 17,
        tokenField: 'max_output_tokens',
        defaultMax: 128000,
        contextWindow: 1050000,
        reasoningOptions: REASONING_OPTIONS.maximumNoNone,
        defaultReasoning: 'medium',
    },
}

export const DEFAULT_MODEL_KEY = '5.6-luna'

// Model used for background conversation-title generation.
export const TITLE_MODEL = 'gpt-5.4-nano'

// Ceiling on how much conversation history we resend per turn. The models
// allow far more (most take 1.05M), but every turn resends the whole array, so
// cost grows with the square of the conversation -- and recall degrades in
// very long contexts. This caps only what is SENT; storage keeps everything.
export const HISTORY_TOKEN_CAP = 100000

// A key starts with the version, as in "5.4-mini".
const versionOf = (key) => {
    const [major, minor = 0] = key.split('-')[0].split('.').map(Number)
    return major * 1000 + minor
}

// The newest version first, and the models of one version by their `order`.
export const modelsInOrder = () =>
    Object.entries(MODELS)
        .map(([key, model]) => ({ key, ...model }))
        .sort((a, b) => versionOf(b.key) - versionOf(a.key) || a.order - b.order)

export const getModel = (key) => MODELS[key] || MODELS[DEFAULT_MODEL_KEY]

export default MODELS
