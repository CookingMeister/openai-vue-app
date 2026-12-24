"""Sending, failing, stopping, branching and saving."""

import re
from copy import copy

from support import APP_URL, add_document, answer_slowly, fake_embeddings, fake_openai, last_chat


def test_answer_is_shown_titled_and_saved(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    assert chat.answers()[-1] == 'Partial answer complete.'
    chat.page.wait_for_timeout(400)
    assert chat.saved()[0]['title'] == 'Fake title'

    chat.load()
    chat.open_saved()
    assert chat.answers() == ['Partial answer complete.']


def test_question_of_one_character_can_be_sent(open_chat):
    chat = open_chat('ok:1')
    send = chat.page.locator('#sendBtn')
    chat.page.fill('#promptInput', '  ')
    assert send.is_disabled()
    chat.page.fill('#promptInput', '2')
    send.click()
    chat.wait()
    chat.ask_and_wait('y')
    assert [m['content'] for m in last_chat()['messages'] if m['role'] == 'user'] == ['2', 'y']


def test_error_mid_answer_keeps_the_text_after_a_reload(open_chat):
    chat = open_chat('midfail:1')
    chat.ask_and_wait('hello there')
    assert 'Partial answer' in chat.answers()[-1] and 'Error' in chat.answers()[-1]

    chat.load()
    assert len(chat.saved()) == 1, 'a failed first turn was not saved'
    chat.open_saved()
    assert 'Partial answer' in chat.answers()[-1] and 'Error' in chat.answers()[-1]


def test_failed_turn_is_shown_after_a_reload_but_never_sent(open_chat):
    chat = open_chat('fail:1')
    chat.ask_and_wait('hello there')
    chat.use_model('ok:1')
    chat.load()
    chat.open_saved()
    assert 'Error' in chat.answers()[0]

    chat.ask_and_wait('second try')
    assert 'Error' not in str(last_chat()['messages'])


def test_retry_without_models_does_not_get_stuck(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.page.route('**/api/models', lambda route: route.abort())
    chat.page.reload()
    chat.page.wait_for_timeout(600)
    chat.open_saved()
    chat.page.locator('.bot-message').hover()
    chat.page.locator('.bi-arrow-clockwise').last.click()
    chat.page.wait_for_timeout(500)
    assert chat.page.locator('.message-bubble.streaming').count() == 0


def test_only_one_question_at_a_time_while_documents_are_searched(open_chat):
    chat = open_chat()
    sent = fake_openai(chat)
    fake_embeddings(chat)
    add_document(chat)

    held = []
    chat.page.unroute('**/api/embeddings')
    chat.page.route('**/api/embeddings', held.append)
    chat.ask('first question')
    chat.page.wait_for_timeout(200)
    chat.ask('second question')
    chat.page.wait_for_timeout(200)
    for route in held:
        route.fulfill(json={'model': 'embeddinggemma-2:270m', 'embeddings': [[1, 0]]})
    chat.page.wait_for_timeout(800)
    assert len(sent) == 1


def test_stop_keeps_the_text_and_allows_another_question(open_chat):
    chat = open_chat('slow:1')
    chat.ask('hello there')
    chat.page.wait_for_timeout(700)
    chat.page.locator('#sendBtn').click()
    chat.wait()
    assert chat.answers()[-1] == 'Partial answer'

    chat.ask('and again')
    chat.page.wait_for_timeout(300)
    assert chat.page.locator('.message-bubble.streaming').count() == 1


def test_editing_a_question_adds_a_branch(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.page.locator('.user-message').hover()
    chat.page.locator('.user-actions .bi-pencil').click()
    chat.page.fill('.edit-prompt-box textarea', 'edited prompt')
    chat.page.get_by_role('button', name='Send').first.click()
    chat.wait()
    assert '2/2' in chat.page.locator('.user-action-row').inner_text()


# --- Closing the page mid-answer ---


def test_a_question_is_saved_before_its_answer(open_chat):
    chat = open_chat('slow:1')
    chat.ask('an important question')
    chat.page.wait_for_timeout(400)
    chat.load()
    chat.open_saved()
    assert chat.page.locator('.user-message').inner_text() == 'an important question'
    assert 'not finished' in chat.answers()[0]

    chat.use_model('ok:1')
    chat.load()
    chat.open_saved()
    chat.page.locator('.bot-message .bi-arrow-clockwise').click()
    chat.wait()
    assert chat.answers() == ['Partial answer complete.']
    assert 'not finished' not in str(last_chat()['messages'])


def test_a_long_answer_is_saved_while_it_is_written(open_chat):
    chat = open_chat()
    answer_slowly(chat, lines=200, pause=50)
    chat.ask('hello there')
    chat.page.wait_for_timeout(4000)
    chat.load()
    chat.open_saved()
    answer = chat.answers()[0]
    assert 'Line 30' in answer and 'not finished' in answer


def test_the_browser_is_asked_to_keep_the_chats(open_chat):
    chat = open_chat('ok:1')
    chat.page.evaluate("""
        () => {
            window.asked = 0
            navigator.storage.persisted = async () => false
            navigator.storage.persist = async () => { asked += 1 }
        }
    """)
    chat.ask_and_wait('hello there')
    chat.ask_and_wait('and again')
    assert chat.page.evaluate('() => asked') == 1


# --- Scrolling ---

DISTANCE_FROM_END = """
() => {
    const { scrollHeight, clientHeight, scrollTop } = document.querySelector('#chatContainer')
    return scrollHeight - clientHeight - scrollTop
}
"""


def test_an_answer_can_be_read_while_the_rest_arrives(open_chat):
    chat = open_chat()
    answer_slowly(chat, lines=120, pause=30)
    jump = chat.page.get_by_role('button', name='Jump to the latest message')

    def distance():
        return chat.page.evaluate(DISTANCE_FROM_END)

    chat.ask('hello there')
    chat.page.get_by_text('Line 40', exact=True).wait_for()
    assert distance() < 100, 'the answer was not followed'
    assert jump.count() == 0

    chat.page.mouse.move(600, 400)
    chat.page.mouse.wheel(0, -300)
    chat.page.wait_for_timeout(300)
    before = chat.page.evaluate("() => document.querySelector('#chatContainer').scrollTop")
    chat.page.wait_for_timeout(500)
    after = chat.page.evaluate("() => document.querySelector('#chatContainer').scrollTop")
    assert before == after and distance() > 250

    jump.click()
    chat.page.wait_for_timeout(300)
    assert distance() < 100 and jump.count() == 0

    chat.page.mouse.move(600, 400)
    chat.page.mouse.wheel(0, -300)
    chat.wait()
    assert distance() > 250, 'the end of the answer moved the page'

    chat.ask('and again')
    chat.page.wait_for_timeout(300)
    assert distance() < 100, 'a new question was not shown'


# --- The same chat in two tabs ---


def open_in_another_tab(chat):
    """The most recent chat, in a second page of the same browser."""
    other = copy(chat)
    other.page = chat.context.new_page()
    other.page.goto(APP_URL)
    other.page.wait_for_selector('.model-control-btn')
    other.page.wait_for_timeout(200)
    other.open_saved()
    return other


def test_questions_asked_in_two_tabs_at_once_are_both_kept(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.use_model('slow:1')
    chat.load()
    chat.open_saved()
    other = open_in_another_tab(chat)

    chat.ask('from the first tab')
    chat.page.wait_for_timeout(500)
    other.ask('from the second tab')
    chat.wait()
    other.wait()
    other.page.wait_for_timeout(300)

    nodes = chat.saved()[0]['tree']['nodes']
    assert sorted(node['content'] for node in nodes if node['role'] == 'user') == [
        'from the first tab',
        'from the second tab',
        'hello there',
    ]
    assert not any(node.get('errorText') for node in nodes)

    # Each tab stays on its own question, with the other one a click away.
    for tab, question in ((chat, 'from the first tab'), (other, 'from the second tab')):
        assert tab.page.locator('.user-message').last.inner_text() == question
        assert re.search(r'[12]/2', tab.page.locator('.user-action-row').last.inner_text())
        assert tab.answers()[-1] == 'Partial answer complete.'


def test_a_chat_open_in_two_tabs_stays_the_same_in_both(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    other = open_in_another_tab(chat)

    chat.ask_and_wait('and again')
    other.page.locator('.user-message', has_text='and again').wait_for()
    assert len(other.answers()) == 2

    delete_last_exchange(other)
    chat.page.locator('.user-message', has_text='and again').wait_for(state='detached')
    chat.ask_and_wait('something else')
    assert len(chat.saved()[0]['tree']['nodes']) == 4, 'a deleted exchange came back'

    other.page.wait_for_timeout(300)
    choose_delete(other)
    other.page.locator('#confirmModal .btn-danger').click()
    chat.page.locator('.toast', has_text='deleted in another tab').wait_for()
    chat.page.get_by_role('heading', name='What can I help with?').wait_for()
    chat.ask_and_wait('start over')
    assert len(chat.saved()) == 1


# --- Deleting ---


def choose_delete(chat):
    """From the menu in the sidebar, which is opened first if need be."""
    if not chat.page.locator('.conversation-item').is_visible():
        chat.page.locator('.sidebar-toggle-btn').click()
        chat.page.wait_for_timeout(350)
    chat.page.locator('.conversation-item').hover()
    chat.page.locator('.conversation-menu-btn').click()
    chat.page.locator('.conversation-item .dropdown-item-danger').click()
    chat.page.wait_for_timeout(300)


def delete_last_exchange(chat):
    chat.page.locator('.bot-message').last.hover()
    chat.page.locator('.bot-message .bi-trash').last.click()
    chat.page.locator('#confirmModal .btn-danger').click()
    chat.page.wait_for_timeout(400)


def test_chat_cannot_be_deleted_mid_answer(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.use_model('slow:1')
    chat.load()
    chat.open_saved()
    chat.ask('again please')
    chat.page.wait_for_timeout(500)
    choose_delete(chat)
    chat.page.locator('.toast').wait_for()
    assert chat.page.locator('#confirmModal').count() == 0
    chat.wait()
    assert len(chat.answers()) == 2, 'the answer was lost'

    choose_delete(chat)
    chat.page.locator('#confirmModal .btn-danger').click()
    chat.page.wait_for_timeout(400)
    assert chat.saved() == []


def test_deleting_a_failed_exchange_saves_no_empty_chat(open_chat):
    chat = open_chat('fail:1')
    chat.ask_and_wait('hello there')
    delete_last_exchange(chat)
    assert all(saved['tree']['nodes'] for saved in chat.saved())


def test_deleting_the_last_exchange_removes_the_chat(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    delete_last_exchange(chat)
    assert chat.saved() == []
    chat.page.get_by_role('heading', name='What can I help with?').wait_for()

    chat.ask_and_wait('start over')
    assert len(chat.saved()) == 1
