import test from 'node:test'
import assert from 'node:assert/strict'

import { continuePrompt, joinAnswer } from '../src/utils/continueAnswer.js'
import { mergeTrees } from '../src/utils/messageTree.js'
import { combineStats, statsRows } from '../src/utils/responseStats.js'

const TEXT = 'The first rule of baking bread is that patience matters more than any single ingr'
const TAIL = continuePrompt(TEXT).split('\n')[3]

test('the model is asked to repeat whole last words', () => {
    assert.ok(TEXT.endsWith(` ${TAIL}`) && TAIL.length > 40)
    assert.equal(continuePrompt('Hi').split('\n')[3], 'Hi')
})

test('the rest is joined where the repeated words end', () => {
    const whole = `${TEXT}edient.`
    assert.equal(joinAnswer(TEXT, `${TAIL}edient.`), whole)
    assert.equal(joinAnswer(TEXT, `Sure! Continuing:\n\n${TAIL}edient.`), whole)
    assert.equal(joinAnswer(TEXT, `${TEXT}edient.`), whole)
})

test('a part of the words is enough', () => {
    const text = 'Some prose first, then a line\nwith\n```js\nlet total = 0'
    assert.equal(joinAnswer(text, '```js\nlet total = 0\nadd()'), `${text}\nadd()`)
    // Too little to go by.
    assert.equal(joinAnswer('We went to the sea', 'sea was cold'), 'We went to the sea sea was cold')
})

test('code goes on in the block it was cut off in', () => {
    const code = 'Try:\n\n```js\nconst total = items\n    .map((item) => item.price)\n'
    const tail = continuePrompt(code).split('\n').slice(3, -2).join('\n')
    const rest = '    .reduce((a, b) => a + b)\n```'

    assert.equal(joinAnswer(code, `\`\`\`js\n${tail}\n${rest}`), code + rest)
    assert.equal(joinAnswer(code, `\`\`\`js\n${rest}`), code + rest)
})

test('code that left out the line break does not join the line before', () => {
    const code = '```java\n    void main() {\n        float d = getDiscount("premium"); // 0.2'
    const tail = 'float d = getDiscount("premium"); // 0.2'
    const whole = `${code}\n    }\n}`

    assert.equal(joinAnswer(code, '    }\n}'), whole)
    assert.equal(joinAnswer(code, `${tail}    }\n}`), whole)
    assert.equal(joinAnswer(code, `${tail}\n    }\n}`), whole)
    assert.equal(joinAnswer('```js\nlet a = 1;', 'let b = 2;'), '```js\nlet a = 1;\nlet b = 2;')
    // In the middle of a line it goes on there.
    assert.equal(joinAnswer('```js\nlet total = add(1,', 'let total = add(1, 2)'), '```js\nlet total = add(1, 2)')
})

test('without the repeated words the join is a good guess', () => {
    assert.equal(joinAnswer('One and', 'two.'), 'One and two.')
    assert.equal(joinAnswer('One and ', 'two.'), 'One and two.')
    assert.equal(joinAnswer('One', '\n\nTwo'), 'One\n\nTwo')
    assert.equal(joinAnswer('One', '  '), 'One')
})

test('a paragraph break at the cut is kept once', () => {
    assert.equal(joinAnswer('One line.\n\n', 'One line.\n\nNext'), 'One line.\n\nNext')
    assert.equal(joinAnswer('One line.\n\n', 'One line. Next'), 'One line.\n\nNext')
})

test('while it arrives, the text never jumps back', () => {
    for (const more of [`Sure: ${TAIL}edient, and time.`, `${TAIL.slice(-20)}edient ${'and '.repeat(200)}`, 'x'.repeat(700)]) {
        let shown = TEXT
        for (let i = 0; i <= more.length; i += 1) {
            const next = joinAnswer(TEXT, more.slice(0, i), { isDone: false })
            assert.ok(next.startsWith(shown), next.slice(-40))
            shown = next
        }
        assert.equal(shown, joinAnswer(TEXT, more))
    }
})

test('the stats count both parts, but not the time between them', () => {
    const part = (startTime, fields) => ({
        model: 'm', inputTokens: 10, outputTokens: 5, rounds: 1, genMs: 1000, startTime, completedAt: startTime + 2000,
        firstTextMs: 300, timing: { loadMs: null, promptMs: 5, outputMs: null }, truncated: true, ...fields,
    })
    const both = combineStats(part(1000), part(900000, { truncated: undefined }))

    assert.deepEqual([both.inputTokens, both.outputTokens, both.rounds], [20, 10, 2])
    assert.equal(both.completedAt - both.startTime, 4000)
    assert.equal(both.truncated, undefined)
    assert.deepEqual(both.timing, { loadMs: null, promptMs: 10, outputMs: null })
    assert.ok(statsRows(both).length)
    assert.equal(combineStats(both, null), both)
})

test('an answer continued in another tab is not cut short again', () => {
    const tree = (content, interrupted) => ({ headId: 'a', nodes: [{ id: 'a', parentId: null, children: [], content, interrupted }] })
    const merged = (own, stored) => mergeTrees(own, stored, new Set(['a']))

    assert.equal(merged(tree('One'), tree('One two')).tree.nodes[0].content, 'One two')
    // This tab is the one that is adding to it.
    assert.deepEqual(merged(tree('One two', true), tree('One')), { tree: tree('One two', true), changed: false })
})
