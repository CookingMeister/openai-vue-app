import test from 'node:test'
import assert from 'node:assert/strict'

import { chunkTextByTokens, estimateContextUsage, estimateTokens, getDocumentRoom, sliceByTokenEstimate } from '../src/composables/useTokens.js'
import { MODELS, modelsInOrder } from '../../server/config/models.js'
import { estimateTokens as serverEstimate } from '../../server/utils/tokens.js'

const PROSE = 'The quick brown fox jumps over the lazy dog. '.repeat(50)
const CHINESE = '这是一个没有空格的句子，'.repeat(800)
const JSON_LINES = Array.from({ length: 3000 }, (_, i) =>
    JSON.stringify({ id: i, email: `c${i}@example.com`, total: i * 1.5 })).join('\n')
const MINIFIED = 'const a=b(c);'.repeat(40000)

test('the client and the server count alike', () => {
    for (const text of ['', ' ', 'a', PROSE, CHINESE, JSON_LINES, 'hi 👋 你好 https://example.com/a/b/c']) {
        assert.equal(estimateTokens(text), serverEstimate(text))
    }
})

test('ordinary words count as before, and text without spaces counts for its length', () => {
    assert.equal(estimateTokens(PROSE), Math.round(450 * 1.3))
    assert.equal(estimateTokens(CHINESE), CHINESE.length)
})

// Counted by the tokenizer of Qwen4.
test('code and tables come close to what a model really counts', () => {
    const table = Array.from({ length: 300 }, (_, i) => `2026-01-05,${i * 7919},North ${i}`).join('\n')

    for (const [text, real] of [[JSON_LINES, 78038], [MINIFIED, 200000], [table, 7244]]) {
        const ratio = estimateTokens(text) / real
        assert.ok(ratio > 0.75 && ratio < 1.25, `${ratio}`)
    }
})

test('a file gets 70% of a large context, and less where the rest would not fit', () => {
    const room = (contextWindow, more) =>
        getDocumentRoom({ contextWindow, reservedOutput: 1024, systemPromptTokens: 700, ...more })

    assert.equal(room(262144), Math.floor(262144 * 0.7))
    assert.equal(room(262144, { ratio: 2 }), Math.floor(262144 * 0.35))
    assert.equal(room(262144, { ratio: 0.5 }), room(262144))
    assert.equal(room(4096), 1471)
    assert.equal(room(2048), 89)
    assert.equal(room(4096, { reservedOutput: 4000 }), 0)
})

test('a large file without line breaks is cut up quickly', () => {
    const started = performance.now()
    const chunks = chunkTextByTokens('x=f(1);'.repeat(700000), 500, 64)
    assert.ok(chunks.length > 1000)
    assert.ok(performance.now() - started < 5000)
})

test('a slice fits its budget and never splits an emoji', () => {
    for (const text of [PROSE, CHINESE, MINIFIED]) {
        const slice = sliceByTokenEstimate(text, 100)
        assert.ok(estimateTokens(slice) <= 100 && estimateTokens(slice) >= 98)
    }
    assert.ok(sliceByTokenEstimate('👋'.repeat(50), 7).isWellFormed())
})

// Within the rounding of the parts it is put together from.
test('every chunk fits, whatever the text, and nothing is lost', () => {
    for (const text of [PROSE, CHINESE, JSON_LINES, MINIFIED, `short\n\n${CHINESE}\n\n${PROSE}`]) {
        const plain = chunkTextByTokens(text, 300, 0)
        const squeeze = (s) => s.replace(/\s+/g, '')

        assert.equal(squeeze(plain.map((c) => c.text).join('')), squeeze(text))
        for (const chunk of plain) {
            assert.ok(chunk.text && estimateTokens(chunk.text) <= 303, `${estimateTokens(chunk.text)}`)
        }
        for (const chunk of chunkTextByTokens(text, 300, 64)) {
            assert.ok(chunk.tokens <= 303 + 64 * 1.5, `${chunk.tokens}`)
        }
    }
})

test('the meter is full when only the room for the answer is left', () => {
    const percent = (draftImageTokens) =>
        estimateContextUsage({ draftImageTokens, contextWindow: 1000, reservedOutput: 200 }).percent

    assert.equal(percent(0), 0)
    assert.equal(percent(400), 50)
    assert.equal(percent(800), 100)
    assert.equal(estimateContextUsage({ contextWindow: 100, reservedOutput: 200 }).percent, 100)
})

test('the newest models are listed first, and those of one version in their order', () => {
    const keys = modelsInOrder().map((m) => m.key)

    assert.equal(keys.length, Object.keys(MODELS).length)
    assert.equal(keys.at(-1), '5.1')
    const version = (key) => Number(key.split('-')[0])
    assert.deepEqual(keys.map(version), keys.map(version).sort((a, b) => b - a))
    assert.deepEqual(keys.filter((k) => k.startsWith('5.6')), ['5.6-sol', '5.6-terra', '5.6-luna'])
})
