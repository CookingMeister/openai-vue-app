import {
    MODELS,
    DEFAULT_MODEL_KEY,
    HISTORY_TOKEN_CAP,
    REASONING_OPTIONS,
    REASONING_LABELS,
    modelsInOrder,
} from '../config/models.js'
import { MAX_SYSTEM_PROMPT_CHARS, SAMPLING_SETTINGS } from '../config/personas.js'
import { APP_RULES, BUILT_IN_PERSONAS } from '../config/systemPrompt.js'
import { limits, profiles } from './ollama.js'
import { compatibleProfiles } from './openaiCompatible.js'
import { estimateTokens } from '../utils/tokens.js'

// Computed once at load -- the rules are a module constant and cannot change at
// runtime.
const APP_RULES_TOKENS = estimateTokens(APP_RULES)

// defaultMax and contextWindow are sent because the client budgets history
// against them (see useTokens.getHistoryTokenBudget). tokenField is not: which
// request key carries the output cap is purely a server concern.
const toClientModel = ({ key, id, label, order, defaultMax, contextWindow, reasoningOptions, defaultReasoning }) => ({
    key,
    id,
    label,
    order,
    defaultMax,
    contextWindow,
    reasoningOptions: reasoningOptions ?? null,
    defaultReasoning: defaultReasoning ?? null,
})

// `server` is what to call it in a sentence. Never publish URL credentials, paths
// or query strings, or a key.
const toClientProvider = ({ id, label, url }, server, { canSetContext, canUnload }) => ({
    id,
    label,
    server,
    canSetContext,
    canUnload,
    origin: URL.canParse(url) ? new URL(url).origin : 'Invalid server URL',
})

const getRegistry = () => ({
    providers: [
        { id: 'openai', label: 'OpenAI', server: 'OpenAI' },
        ...profiles().map((p) => toClientProvider(p, 'Ollama', { canSetContext: true, canUnload: true })),
        // Their context is fixed when they are started, and a model stays loaded.
        ...compatibleProfiles().map((p) =>
            toClientProvider(p, p.label, { canSetContext: false, canUnload: false }),
        ),
    ],
    ollamaLimits: limits(),
    models: modelsInOrder().map(toClientModel),
    defaultModelKey: DEFAULT_MODEL_KEY,
    historyTokenCap: HISTORY_TOKEN_CAP,
    personas: BUILT_IN_PERSONAS,
    // Only to show. The server adds them itself, and the client reserves room for them.
    appRules: APP_RULES,
    appRulesTokens: APP_RULES_TOKENS,
    personaLimits: { prompt: MAX_SYSTEM_PROMPT_CHARS, sampling: SAMPLING_SETTINGS },
    reasoningLabels: REASONING_LABELS,
    reasoningOptions: REASONING_OPTIONS,
    count: Object.keys(MODELS).length,
})

export default { getRegistry }
