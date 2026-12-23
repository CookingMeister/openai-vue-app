import test from 'node:test'
import assert from 'node:assert/strict'

import { mergeTrees, pathFromStoredTree } from '../src/utils/messageTree.js'

const node = (id, parentId, children = [], fields = {}) => ({
    id, parentId, children, activeChild: children.at(-1) ?? null, content: id, ...fields,
})
const ids = (tree) => tree.nodes.map((n) => n.id)

// A question and its answer, which two tabs have read.
const shared = ['q', 'a']

test('exchanges from two tabs become versions beside each other', () => {
    const own = { headId: 'a1', nodes: [node('q', null, ['a']), node('a', 'q', ['q1']), node('q1', 'a', ['a1']), node('a1', 'q1')] }
    const stored = { headId: 'a2', nodes: [node('q', null, ['a']), node('a', 'q', ['q2']), node('q2', 'a', ['a2']), node('a2', 'q2')] }
    const { tree, changed } = mergeTrees(own, stored, new Set([...shared, 'q1', 'a1']))

    assert.equal(changed, true)
    assert.deepEqual(ids(tree), ['q', 'a', 'q1', 'a1', 'q2', 'a2'])
    assert.deepEqual(tree.nodes[1].children, ['q1', 'q2'])
    assert.deepEqual(tree.nodes[4].children, ['a2'])
    assert.deepEqual(pathFromStoredTree(tree).map((n) => n.id), ['q', 'a', 'q1', 'a1'])
    assert.deepEqual(own.nodes[1].children, ['q1'], 'the tree being saved was changed')
})

test('what was deleted here stays deleted, with what another tab put below it', () => {
    const own = { headId: 'a', nodes: [node('q', null, ['a']), node('a', 'q')] }
    const stored = { headId: 'q2', nodes: [
        node('q', null, ['a']), node('a', 'q', ['q1']), node('q1', 'a', ['a1']), node('a1', 'q1', ['q2']), node('q2', 'a1'),
    ] }
    const { tree, changed } = mergeTrees(own, stored, new Set([...shared, 'q1', 'a1']))

    assert.equal(changed, false)
    assert.deepEqual(ids(tree), shared)
})

test('an answer another tab has finished replaces the part of it read here', () => {
    const part = node('a', 'q', ['q1'], { content: 'Par', interrupted: true, errorText: 'Not finished' })
    const own = { headId: 'q1', nodes: [node('q', null, ['a']), part, node('q1', 'a')] }
    const stored = { headId: 'a', nodes: [node('q', null, ['a']), node('a', 'q', [], { content: 'Part and rest' })] }
    const { tree, changed } = mergeTrees(own, stored, new Set([...shared, 'q1']))

    assert.equal(changed, true)
    assert.deepEqual(tree.nodes[1], { ...node('a', 'q', ['q1']), content: 'Part and rest' })

    // The other way round, the finished one is ours and stays.
    assert.equal(mergeTrees(stored, { nodes: [part] }, new Set(shared)).tree.nodes[1].content, 'Part and rest')
})

test('a chat that is new, or stored as a flat list, is saved as it is', () => {
    const own = { headId: 'a', nodes: [node('q', null, ['a']), node('a', 'q')] }

    assert.deepEqual(mergeTrees(own, undefined, new Set()), { tree: own, changed: false })
})
