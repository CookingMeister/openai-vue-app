"""Sending, failing, stopping, branching and saving."""

from support import add_document, fake_embeddings, fake_openai, last_chat


def test_answer_is_shown_titled_and_saved(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    assert chat.answers()[-1] == 'Partial answer complete.'
    chat.page.wait_for_timeout(400)
    assert chat.saved()[0]['title'] == 'Fake title'

    chat.load()
    chat.open_saved()
    assert chat.answers() == ['Partial answer complete.']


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
    assert 'assistant' in chat.answers()[0], 'no welcome message'

    chat.ask_and_wait('start over')
    assert len(chat.saved()) == 1
