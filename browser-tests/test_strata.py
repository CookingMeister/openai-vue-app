"""Strata, a local server that speaks OpenAI's chat completions API."""

import pytest

from support import WATCH_STATUS, attach_file, received, set_strata_state

MODEL = 'strata-model'
SECOND = 'second-model'


@pytest.fixture
def open_strata(open_chat):
    yield lambda **options: open_chat(MODEL, provider='strata', **options)
    set_strata_state('')


def last_request():
    return received('STRATA')[-1]


def test_model_context_and_thinking_levels_are_known_at_once(open_chat):
    chat = open_chat()
    chat.open_model_menu()
    chat.page.select_option('#provider', 'strata')
    option = chat.page.locator('.model-option', has_text=MODEL)
    option.wait_for()
    names = chat.page.locator('.model-option').all_inner_texts()
    assert len(names) == 2
    assert '262,144 context' in names[0] and 'Loaded' not in names[1]
    assert not chat.page.locator('.model-eject').count(), 'Strata cannot eject'
    option.click()

    # The same after a reload, without asking the server again.
    for _ in range(2):
        chat.open_model_menu()
        chips = chat.page.locator('.reasoning-chip').all_inner_texts()
        assert [chip.strip() for chip in chips] == ['Default', 'Off', 'Low', 'X High']
        assert '262.1k' in chat.page.locator('.model-control-footer').inner_text()
        chat.load()


def test_switching_models_learns_about_the_new_one(open_strata):
    chat = open_strata()
    chat.open_model_menu()
    chat.page.get_by_label('Refresh models').click()
    chat.page.locator('.model-option', has_text=SECOND).click()
    assert chat.page.locator('.context-widget-text').inner_text().endswith('/ ?')
    chat.ask_and_wait('hello there')
    assert last_request()['model'] == SECOND

    chat.open_model_menu()
    chips = chat.page.locator('.reasoning-chip').all_inner_texts()
    assert [chip.strip() for chip in chips] == ['Default', 'Off', 'High']
    assert '131.1k' in chat.page.locator('.model-control-footer').inner_text()
    assert '131,072 context' in chat.page.locator('.model-option', has_text=SECOND).inner_text()
    assert 'Loaded' not in chat.page.locator('.model-option', has_text=MODEL).inner_text()


def test_inspecting_offers_to_load_the_model(open_chat):
    chat = open_chat(SECOND, provider='strata')
    try:
        loads = len(received('STRATA-LOAD'))
        chat.open_connections()
        dialog = chat.page.locator('#connectionsModal')
        assert 'Context not known yet' in dialog.inner_text()
        chat.page.get_by_text('Inspect model').click()
        load = chat.page.get_by_role('button', name='Load model')
        load.wait_for()
        assert len(received('STRATA-LOAD')) == loads, 'loaded without being asked to'

        load.click()
        chat.page.get_by_text('Inspected at').wait_for()
        assert [request['model'] for request in received('STRATA-LOAD')[loads:]] == [SECOND]
        text = dialog.inner_text()
        assert 'Plan for 131,072 tokens' in text and 'Off, High' in text
        assert load.count() == 0
        chat.close_dialog()
        assert '131.1k' in chat.page.locator('.context-widget-text').inner_text()
    finally:
        set_strata_state('')


def test_web_search_loads_a_model_of_unknown_context_first(open_chat):
    chat = open_chat(SECOND, provider='strata')
    try:
        loads = len(received('STRATA-LOAD'))
        chat.switch_on('Web Search')
        chat.ask_and_wait('What is new?')
        assert [load['model'] for load in received('STRATA-LOAD')[loads:]] == [SECOND]
        assert 'Searched the web' in chat.page.locator('.web-search-note').inner_text()
    finally:
        set_strata_state('')


def test_file_is_cut_to_the_context_of_the_chosen_model(open_strata):
    chat = open_strata()
    chat.open_model_menu()
    chat.page.get_by_label('Refresh models').click()
    chat.page.locator('.model-option', has_text=SECOND).wait_for()
    chat.page.locator('.model-control-btn').click()
    attach_file(chat, 'word ' * 200_000)
    titles = len(received('STRATA-TITLE'))

    def words_sent():
        return last_request()['messages'][0]['content'].count('word ')

    def words_that_fit(context):
        # What is kept for the answer, for being wrong, and roughly for the system prompt.
        # The chat gets a quarter of the rest. A word is 1.3 tokens.
        return (context - 16384 - 8000 - 400) * 0.75 / 1.3

    status = chat.page.locator('#docStatus')
    assert 'notes.txt (first 68%)' in status.inner_text()
    chat.ask_and_wait('hello there')
    assert words_sent() == pytest.approx(words_that_fit(262144), rel=0.01)

    # A title would make the server read the file again.
    chat.page.wait_for_timeout(300)
    assert len(received('STRATA-TITLE')) == titles
    # The file's name tells it apart from other chats about the same file.
    assert chat.saved()[0]['title'] == 'notes.txt: hello there'

    # The context of the other one is only known once it is loaded.
    loads = len(received('STRATA-LOAD'))
    chat.open_model_menu()
    chat.page.locator('.model-option', has_text=SECOND).click()
    assert '%' not in status.inner_text()
    chat.ask_and_wait('and now?')
    assert [load['model'] for load in received('STRATA-LOAD')[loads:]] == [SECOND]
    assert words_sent() == pytest.approx(words_that_fit(131072), rel=0.01)
    assert 'notes.txt (first 30%)' in status.inner_text()
    assert chat.saved()[0]['title'] == 'notes.txt: hello there'

    chat.page.locator('.action-control-btn').click()
    chat.page.get_by_text('Delete file context').click()
    chat.ask_and_wait('thank you')
    chat.page.wait_for_timeout(300)
    assert len(received('STRATA-TITLE')) == titles + 1
    assert chat.saved()[0]['title'] == 'Strata title'


def test_answer_thinking_statistics_and_title(open_strata):
    chat = open_strata()
    chat.page.evaluate(WATCH_STATUS)
    chat.ask_and_wait('hello there')
    assert chat.answers()[-1] == 'Strata answers.'
    assert 'Strata is thinking' in chat.status_history()
    assert not [text for text in chat.status_history() if 'Ollama' in text]

    request = last_request()
    assert request['model'] == MODEL
    assert request['messages'][-1] == {'role': 'user', 'content': 'hello there'}
    assert 'reasoning_effort' not in request and 'max_tokens' not in request

    [stats] = [node['stats'] for node in chat.saved()[0]['tree']['nodes'] if node.get('stats')]
    assert (stats['inputTokens'], stats['outputTokens'], stats['cachedTokens']) == (1000, 120, 800)
    assert stats['timing']['promptTokens'] == 200 and stats['timing']['outputMs'] == 4000

    chat.page.wait_for_timeout(300)
    assert chat.saved()[0]['title'] == 'Strata title'
    assert received('STRATA-TITLE')[-1]['reasoning_effort'] == 'none'


def test_thinking_choice_is_sent_in_its_own_words(open_strata):
    chat = open_strata()
    for choice, sent in (('X High', 'xhigh'), ('Off', 'none')):
        chat.open_model_menu()
        if chat.page.get_by_text('Check options').count():
            chat.page.get_by_text('Check options').click()
        chat.page.locator('.reasoning-chip').get_by_text(choice, exact=True).click()
        chat.ask_and_wait('hello there')
        assert last_request()['reasoning_effort'] == sent


def test_split_tool_calls_are_put_together(open_strata):
    chat = open_strata()
    searches = len(received('EXA'))
    chat.switch_on('Web Search')
    chat.ask_and_wait('What is new?')
    assert [search['query'] for search in received('EXA')[searches:]] == [
        'first search',
        'second search',
    ]
    assert 'Searched the web' in chat.page.locator('.web-search-note').inner_text()

    call, *results = last_request()['messages'][-3:]
    assert call['reasoning_content'] == 'I should look.'
    assert call['tool_calls'][1]['function'] == {
        'name': 'web_search',
        'arguments': '{"query": "second search"}',
    }
    assert [result['tool_call_id'] for result in results] == ['call_1_0', 'call_1_1']


def test_stop_reaches_the_server(open_strata):
    chat = open_strata()
    closed = len(received('STRATA-CLOSED'))
    chat.ask('take your time')
    chat.page.locator('.bot-message', has_text='Strata').wait_for()
    chat.page.get_by_role('button', name='Stop').click()
    chat.wait()
    chat.page.wait_for_timeout(300)
    assert received('STRATA-CLOSED')[closed:] == [False]
    assert chat.answers()[-1] == 'Strata'


@pytest.mark.parametrize(
    ('state', 'question', 'explanation'),
    [
        ('locked', 'hello there', 'Check STRATA_REMOTE_API_KEY'),
        ('other model', 'hello there', 'Strata no longer offers strata-model'),
        ('', 'far too long', 'too long for the context'),
        ('', 'break off', 'Strata reported a generation error'),
    ],
)
def test_failure_is_explained(open_strata, state, question, explanation):
    chat = open_strata()
    set_strata_state(state)
    requests = len(received('STRATA'))
    chat.ask_and_wait(question)
    answer = chat.answers()[-1]
    assert explanation in answer
    assert 'secret detail' not in answer and 'test-key' not in answer
    assert len(received('STRATA')) - requests == (0 if state else 1)


def test_connections_offers_only_what_strata_allows(open_chat):
    chat = open_chat()
    chat.open_connections()
    chat.page.select_option('#connection-profile', 'strata')
    chat.page.get_by_text('Test connection').click()
    chat.page.get_by_text('2 models available').wait_for()
    chat.page.fill('#connection-model', MODEL)
    chat.page.get_by_text('Custom token budget').click()
    dialog = chat.page.locator('#connectionsModal')
    assert 'Request this context size' not in dialog.inner_text()
    assert 'sent to Strata' in dialog.inner_text()
    assert chat.page.get_by_label('Context window').input_value() == '262144'
    chat.page.get_by_label('Max output').fill('777')
    chat.page.get_by_role('button', name='Save and select').click()
    chat.ask_and_wait('hello there')
    assert last_request()['max_tokens'] == 777
    assert 'test-key' not in chat.page.evaluate("async () => (await fetch('/api/models')).text()")
