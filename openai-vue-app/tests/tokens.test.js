import test from 'node:test'
import assert from 'node:assert/strict'

import { chunkTextByTokens, estimateTokens, sliceByTokenEstimate } from '../src/composables/useTokens.js'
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
    // Between two and four characters to a token.
    for (const text of [JSON_LINES, MINIFIED]) {
        const perToken = text.length / estimateTokens(text)
        assert.ok(perToken > 2 && perToken < 4, `${perToken}`)
    }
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
