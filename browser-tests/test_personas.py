"""Personas: the system prompt and sampling settings of a chat."""

from support import last_chat, received

PERSONA = '.persona-btn'
DIALOG = '#personasModal'


def choose(chat, name):
    chat.page.locator(PERSONA).click()
    chat.page.locator('.persona-control .dropdown-item', has_text=name).click()
    chat.page.wait_for_timeout(200)


def open_editor(chat):
    chat.page.locator('[aria-label=Personas]').click()
    chat.page.wait_for_selector(DIALOG)


def press(chat, name):
    chat.page.locator(DIALOG).get_by_role('button', name=name, exact=True).click()
    chat.page.wait_for_timeout(200)


def create(chat, name, prompt, **sampling):
    open_editor(chat)
    press(chat, 'New')
    chat.page.fill('#persona-name', name)
    chat.page.fill('#persona-prompt', prompt)
    for key, value in sampling.items():
        chat.page.fill(f'#persona-{key}', value)
    press(chat, 'Save and use')


def current(chat):
    return chat.page.locator(PERSONA).inner_text().strip()


RULES = 'Your answers are shown in a chat app'
GENERAL = 'You are a precise, knowledgeable assistant'


def persona_sent():
    """What follows the rules that the app always sends."""
    first = last_chat()['messages'][0]
    assert first['role'] == 'system' and first['content'].startswith(RULES)
    return first['content'].partition('```text block.')[2].strip()


def test_a_persona_is_sent_with_every_question_and_survives_a_reload(open_chat):
    chat = open_chat('ok:1')
    create(chat, 'Pirate', 'Talk like a pirate.', temperature='0.3', top_k='40')
    assert current(chat) == 'Pirate'

    chat.ask_and_wait('hello there')
    assert persona_sent() == 'Talk like a pirate.'
    assert last_chat()['options'] == {'temperature': 0.3, 'top_k': 40}

    chat.load()
    assert current(chat) == 'Pirate'
    choose(chat, 'Default')
    chat.ask_and_wait('hello again')
    assert persona_sent().startswith(GENERAL)
    assert last_chat()['options'] == {}


def test_strata_gets_the_sampling_too(open_chat):
    chat = open_chat('strata-model', provider='strata')
    create(chat, 'Terse', 'Be brief.', min_p='0.05', repeat_penalty='1.1')
    chat.ask_and_wait('hello there')
    sent = received('STRATA')[-1]
    assert sent['messages'][0]['content'].endswith('\n\nBe brief.')
    assert (sent['min_p'], sent['repeat_penalty']) == (0.05, 1.1)
    assert 'temperature' not in sent


def test_each_chat_keeps_its_own_persona(open_chat):
    chat = open_chat('ok:1')
    create(chat, 'Pirate', 'Talk like a pirate.')
    chat.ask_and_wait('first question')

    chat.page.locator('.new-chat-btn').click()
    assert current(chat) == 'Pirate', 'a new chat starts with the last choice'
    choose(chat, 'Default')
    chat.ask_and_wait('second question')

    chat.load()
    assert current(chat) == 'Default'
    chat.page.locator('.sidebar-toggle-btn').click()
    chat.page.locator('.conversation-main').nth(1).click()
    chat.page.wait_for_timeout(400)
    assert current(chat) == 'Pirate'

    # Changing it is saved without a question, and does not reorder the chats.
    choose(chat, 'Default')
    chat.page.wait_for_timeout(200)
    saved = sorted(chat.saved(), key=lambda c: c['updatedAt'])
    assert [c['personaId'] for c in saved] == ['default', 'default']


def test_a_chat_from_before_personas_uses_the_default(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    create(chat, 'Pirate', 'Talk like a pirate.')
    chat.page.evaluate("""async () => {
        const request = (r) => new Promise((resolve) => { r.onsuccess = () => resolve(r.result) })
        const db = await request(indexedDB.open('PLBChatDB'))
        const store = db.transaction('conversations', 'readwrite').objectStore('conversations')
        const [chat] = await request(store.getAll())
        delete chat.personaId
        await request(store.put(chat))
        db.close()
    }""")
    chat.load()
    assert current(chat) == 'Pirate'
    chat.open_saved()
    assert current(chat) == 'Default'


def test_the_header_only_picks_and_the_sidebar_only_edits(open_chat):
    chat = open_chat('slow:1')
    items = chat.page.locator('.persona-control .dropdown-item').all_text_contents()
    assert [text.strip() for text in items] == ['Default', 'C and PL/B']

    button = chat.page.locator('[aria-label=Personas]')
    button.click()
    chat.page.wait_for_selector(DIALOG)
    chat.close_dialog()

    chat.ask('hello there')
    chat.page.locator('.message-bubble.streaming').wait_for()
    assert button.is_disabled()
    chat.wait()
    assert button.is_enabled()


def test_the_default_is_copied_rather_than_changed(open_chat):
    chat = open_chat('ok:1')
    open_editor(chat)
    assert chat.page.locator('#persona-prompt').get_attribute('readonly') is not None
    assert chat.page.locator('#persona-name').count() == 0

    press(chat, 'Duplicate')
    assert chat.page.input_value('#persona-name') == 'Default copy'
    assert chat.page.input_value('#persona-prompt').startswith(GENERAL)
    press(chat, 'Save')
    assert current(chat) == 'Default', 'Save alone does not switch'


def test_unsaved_changes_are_not_lost_by_accident(open_chat):
    chat = open_chat('ok:1')
    open_editor(chat)
    chat.close_dialog()
    assert chat.page.locator(DIALOG).count() == 0, 'nothing to ask about'

    open_editor(chat)
    press(chat, 'New')
    chat.page.fill('#persona-prompt', 'A long prompt.')
    chat.close_dialog()
    chat.page.get_by_role('button', name='Keep editing').click()
    assert chat.page.input_value('#persona-prompt') == 'A long prompt.'

    chat.close_dialog()
    chat.page.get_by_role('button', name='Discard', exact=True).click()
    chat.page.wait_for_timeout(200)
    assert chat.page.locator(DIALOG).count() == 0
    open_editor(chat)
    assert chat.page.locator('#persona-select option').all_inner_texts() == ['Default', 'C and PL/B']


def test_deleting_the_persona_in_use_falls_back_to_the_default(open_chat):
    chat = open_chat('ok:1')
    create(chat, 'Pirate', 'Talk like a pirate.')
    chat.ask_and_wait('hello there')
    open_editor(chat)
    press(chat, 'Delete')
    press(chat, 'Save')
    assert current(chat) == 'Default'
    chat.ask_and_wait('hello again')
    assert persona_sent().startswith(GENERAL)


def test_a_value_out_of_range_is_not_saved(open_chat):
    chat = open_chat('ok:1')
    create(chat, 'Hot', 'Hi.', temperature='5')
    assert chat.page.locator(DIALOG).count() == 1
    chat.page.fill('#persona-temperature', '1.5')
    press(chat, 'Save and use')
    assert chat.page.locator(DIALOG).count() == 0


def test_the_prompt_counts_towards_the_context(open_chat):
    chat = open_chat('ok:1')

    def tokens():
        chat.page.locator('.context-widget').click()
        row = chat.page.locator('.context-pop .ui-surface-pop-row', has_text='System prompt')
        text = row.locator('span').last.inner_text()
        chat.page.keyboard.press('Escape')
        chat.page.locator('#promptInput').click()
        return int(text.replace(',', ''))

    default = tokens()
    create(chat, 'Blank', '')
    assert 0 < tokens() < default, 'the rules of the app are always sent'
    chat.ask_and_wait('hello there')
    assert persona_sent() == ''


def test_c_and_plb_is_built_in(open_chat):
    chat = open_chat('ok:1')
    choose(chat, 'C and PL/B')
    chat.ask_and_wait('hello there')
    assert 'Sunbelt PLB' in persona_sent() and 'C89' in persona_sent()

    open_editor(chat)
    assert chat.page.locator('#persona-prompt').get_attribute('readonly') is not None
    chat.page.get_by_text('Rules the app always adds').click()
    assert chat.page.locator(f'{DIALOG} .rules').inner_text().startswith(RULES)
    press(chat, 'Duplicate')
    assert chat.page.input_value('#persona-name') == 'C and PL/B copy'
