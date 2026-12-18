"""Web search with Ollama models. The server's side has unit tests of its own."""

import time

from support import (
    CRAMPED,
    ROOMY,
    SOME_TEXT,
    WATCH_STATUS,
    fake_openai,
    last_chat,
    received,
    sse,
    unload_models,
)


def notes(chat):
    return [text.strip() for text in chat.page.locator('.web-search-note').all_inner_texts()]


def test_answer_without_a_search_says_so(open_chat):
    chat = open_chat('ok:1', ROOMY)
    chat.switch_on('Web Search')
    chat.ask_and_wait('what is new')
    assert notes(chat) == ['Web search was not used']


def test_search_by_openai_is_noted(open_chat):
    response = {'id': 'r', 'model': 'g', 'output': [{'type': 'web_search_call'}]}
    chat = open_chat()
    fake_openai(chat, sse(SOME_TEXT, {'type': 'response.completed', 'response': response}))
    chat.switch_on('Web Search')
    chat.ask_and_wait('what is new')
    assert notes(chat) == ['Searched the web']


def test_search_open_and_list_the_cited_pages(open_chat):
    chat = open_chat('web:1', ROOMY)
    contacted = []
    chat.page.on('request', lambda request: contacted.append(request.url))
    before = len(received('EXA'))
    chat.ask_and_wait('no web yet')
    assert len(received('EXA')) == before and 'tools' not in last_chat(), 'searched while off'

    chat.switch_on('Web Search')
    chat.page.evaluate(WATCH_STATUS)
    chat.ask_and_wait('what is new in Vue')
    search, page = received('EXA')[before:]
    assert (search['name'], search['query']) == ('web_search_exa', 'what is new in Vue')
    assert (page['name'], page['urls']) == ('web_fetch_exa', ['https://site0.example/post'])
    assert {'Searching the web...', 'Reading site0.example...'} <= set(chat.status_history())

    links = chat.page.locator('.bot-message').last.locator('a.citation-chip')
    assert links.count() == 2, 'the page that was not cited is listed too'
    assert links.first.get_attribute('href') == 'https://site0.example/post'
    assert 'noopener' in links.first.get_attribute('rel')
    assert chat.page.locator('.bot-message img').count() == 0
    assert not any('evil.example' in url for url in contacted), 'a picture loaded by itself'

    chat.load()
    chat.open_saved()
    assert chat.page.locator('a.citation-chip').count() == 2, 'sources lost after a reload'
    assert notes(chat) == ['Searched the web'], 'shown for the question asked without it too'


def test_address_the_model_made_up_is_not_opened(open_chat):
    chat = open_chat('evil:1', ROOMY)
    chat.switch_on('Web Search')
    before = len(received('EXA'))
    chat.ask_and_wait('what is new')
    assert [request['name'] for request in received('EXA')[before:]] == ['web_search_exa']
    assert 'Only pages from your search results' in last_chat()['messages'][-1]['content']


def test_free_limit_is_explained_and_still_answered(open_chat):
    chat = open_chat('web:1', ROOMY)
    chat.switch_on('Web Search')
    chat.ask('over the limit')
    chat.page.locator('.toast', has_text='free search limit').wait_for()
    chat.wait()
    assert 'The search failed.' in chat.answers()[-1]
    assert notes(chat) == ['Web search failed']


def test_first_question_to_a_model_that_is_not_loaded_can_search(open_chat):
    unload_models()
    chat = open_chat('web:1')
    loads = len(received('LOAD'))
    chat.switch_on('Web Search')
    chat.ask_and_wait('what is new')
    assert chat.page.locator('a.citation-chip').count() == 2
    assert chat.page.locator('.toast').count() == 0
    chat.ask_and_wait('and what else')
    assert len(received('LOAD')) == loads + 1, 'loaded again though the context is known'


def test_small_context_answers_without_searching(open_chat):
    chat = open_chat('web:1', CRAMPED)
    chat.switch_on('Web Search')
    before = len(received('EXA'))
    chat.ask('what is new')
    chat.page.locator('.toast', has_text='Answering without web search').wait_for()
    chat.wait()
    assert len(received('EXA')) == before
    assert 'tools' not in last_chat()


def test_stop_works_during_a_search(open_chat):
    chat = open_chat('web:1', ROOMY)
    chat.switch_on('Web Search')
    before = len(received('CHAT'))
    chat.ask('take your time')
    chat.page.locator('#statusText', has_text='Searching the web').wait_for()
    started = time.time()
    chat.page.locator('#sendBtn').click()
    chat.page.locator('#statusText', has_text='Stopped').wait_for()
    assert time.time() - started < 2
    chat.page.wait_for_timeout(500)
    assert len(received('CHAT')) == before + 1, 'went on after the stop'
    assert chat.page.locator('.toast').count() == 0


def test_model_without_tools_is_told_to_switch(open_chat):
    chat = open_chat('plain:1', ROOMY)
    chat.switch_on('Web Search')
    chat.ask('what is new')
    chat.page.locator('.message-error', has_text='cannot use tools').wait_for()
