"""Embedding files and searching them."""

import json
import re

from support import APP_URL, add_document, fake_embeddings, last_chat, received


def test_settings_can_be_saved_with_enter(open_chat):
    chat = open_chat()
    chat.page.locator('[aria-label="RAG Settings"]').click()
    chat.page.fill('#ragTopK', '9')
    chat.page.press('#ragTopK', 'Enter')
    chat.page.wait_for_timeout(200)
    saved = chat.page.evaluate("() => localStorage['chatApp.ragSettings']")
    assert json.loads(saved)['settings']['topK'] == 9


def test_model_searches_again_and_cites_each_passage_once(open_chat):
    chat = open_chat('tool:1')
    embedded = fake_embeddings(chat)
    add_document(chat)
    before = len(received('CHAT'))
    chat.ask_and_wait('what is the rate')

    answer = chat.answers()[-1]
    assert answer.startswith('Let me check.') and 'Final answer [1] after 1' in answer
    first, second = received('CHAT')[before:]
    assert 'rate is' in first['messages'][-1]['content']
    assert json.loads(second['messages'][-1]['content'])['found']
    assert embedded[-1] == ['beta 0']
    sources = chat.page.locator('.citation-chip').all_inner_texts()
    assert sources and len(set(sources)) == len(sources)


def test_vague_question_still_names_the_documents(open_chat):
    chat = open_chat('tool:1')
    fake_embeddings(chat)
    add_document(chat)
    # Nothing matches the question itself, only the model's own search.
    fake_embeddings(chat, lambda text: [1, 0.9] if 'beta' in text else [-1, 0])
    before = len(received('CHAT'))
    chat.ask_and_wait('tell me about this file')
    assert 'rates.txt' in received('CHAT')[before]['messages'][-1]['content']
    assert 'Final answer' in chat.answers()[-1]
    assert chat.page.locator('.citation-chip').count() > 0


def test_model_that_keeps_searching_has_to_answer(open_chat):
    chat = open_chat('loop:1')
    fake_embeddings(chat)
    add_document(chat)
    chat.ask_and_wait('what is the rate')
    assert 'Final answer [1] after 5' in chat.answers()[-1]


def test_model_without_tools_still_gets_the_passages(open_chat):
    chat = open_chat('plain:1')
    fake_embeddings(chat)
    add_document(chat)
    chat.ask_and_wait('what is the rate')
    assert 'complete' in chat.answers()[-1]
    assert 'tools' not in last_chat()
    assert 'rate is' in last_chat()['messages'][-1]['content']


def test_failed_search_is_reported_and_still_answered(open_chat):
    chat = open_chat('tool:1')
    fake_embeddings(chat)
    add_document(chat)
    fake_embeddings(chat, fail=True)
    chat.ask('what is the rate')
    chat.page.locator('.toast', has_text='Answering without your documents').wait_for()
    chat.wait()
    assert 'tools' not in last_chat()
    assert 'Final answer' in chat.answers()[-1]


def test_tiny_context_is_not_filled_with_passages(open_chat):
    budget = {'contextWindow': 2048, 'defaultMax': 512, 'setContext': False}
    chat = open_chat('tool:1', budget)
    embedded = fake_embeddings(chat)
    add_document(chat)
    before = len(embedded)
    chat.ask('what is the rate')
    chat.page.locator('.toast', has_text='No room left').wait_for()
    chat.wait()
    assert len(embedded) == before
    assert 'tools' not in last_chat()


# An index and settings as the app stored them when OpenAI made the embeddings.
CREATE_OLD_INDEX = """
async () => {
    const open = indexedDB.open('embeddingsDB', 2)
    open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('vectors', { keyPath: 'id' })
        store.createIndex('bySource', 'metadata.source')
    }
    await new Promise((resolve) => { open.onsuccess = resolve })

    const change = open.result.transaction('vectors', 'readwrite')
    for (let i = 0; i < 12; i++) {
        change.objectStore('vectors').put({
            id: `old.txt::${i}`,
            embedding: Array(1536).fill(0.1),
            text: `Alpha chunk ${i}`,
            tokens: 3,
            metadata: { source: 'old.txt', chunkIndex: i, totalChunks: 12 },
        })
    }
    await new Promise((resolve) => { change.oncomplete = resolve })
    open.result.close()

    localStorage['chatApp.ragSettings'] = JSON.stringify({
        version: 2,
        settings: {
            topK: 9, minSim: 0.33, chunkingTokens: 500,
            budgetTokens: 8000, overlapTokens: 64, minSnippetTokens: 250,
        },
    })
}
"""


def test_index_from_an_older_version_is_reindexed_on_request(open_chat):
    chat = open_chat('tool:1', load=False)
    chat.page.route(
        '**/blank', lambda route: route.fulfill(body='<html></html>', content_type='text/html')
    )
    chat.page.goto(f'{APP_URL}blank')
    chat.page.evaluate(CREATE_OLD_INDEX)
    chat.load()
    count = chat.page.locator('#docStatus')
    reindex = chat.page.get_by_role('button', name=re.compile('Re-index'))

    embedded = fake_embeddings(chat)
    assert '0/1 embedded' in count.inner_text()
    chat.ask_and_wait('hello there')
    assert not embedded and 'tools' not in last_chat(), 'searched an outdated index'
    chat.page.locator('[aria-label="RAG Settings"]').click()
    chat.page.get_by_text('needs re-indexing').wait_for()
    assert chat.page.locator('#ragTopK').input_value() == '9'
    assert chat.page.locator('#ragMinSim').input_value() == '0.6'
    chat.close_dialog()

    fake_embeddings(chat, fail=True)
    reindex.click()
    chat.page.locator('.toast', has_text='Re-indexing stopped').wait_for()
    assert reindex.count() == 1, 'cannot be tried again'

    embedded = fake_embeddings(chat)
    reindex.click()
    chat.page.get_by_text('1/1 embedded').wait_for()
    assert [text for batch in embedded for text in batch] == [f'Alpha chunk {i}' for i in range(12)]
    before = len(received('CHAT'))
    chat.ask_and_wait('what is the rate')
    assert 'Alpha chunk' in received('CHAT')[before]['messages'][-1]['content']

    chat.load()
    assert '1/1 embedded' in count.inner_text()
    assert reindex.count() == 0
