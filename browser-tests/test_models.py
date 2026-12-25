"""The model menu, thinking controls and the Connections dialog."""

import time

from support import last_chat, received, unload_models

# --- Token budget ---


def test_no_budget_is_suggested_for_an_unknown_context(open_chat):
    unload_models()
    chat = open_chat('cold:1')
    chat.open_connections()
    chat.page.get_by_label('Custom token budget').check()
    context = chat.page.get_by_label('Context window')
    output = chat.page.get_by_label('Max output')
    assert (context.input_value(), output.input_value()) == ('', '')

    chat.page.get_by_role('button', name='Save and select').click()
    chat.page.wait_for_timeout(200)
    assert chat.page.locator('#connectionsModal').count() == 1, 'saved without numbers'

    chat.page.get_by_role('button', name='Load model').click()
    chat.page.wait_for_function("document.querySelector('#connectionsModal [type=number]').value")
    assert (context.input_value(), output.input_value()) == ('131072', '16384')
    assert chat.page.get_by_role('button', name='Load model').count() == 0
    chat.page.get_by_role('button', name='Save and select').click()
    chat.ask_and_wait('hello there')
    assert last_chat()['options']['num_predict'] == 16384


def test_a_budget_can_be_entered_for_an_unknown_context(open_chat):
    unload_models()
    chat = open_chat('cold:1')
    chat.open_connections()
    chat.page.get_by_label('Custom token budget').check()
    chat.page.get_by_label('Context window').fill('8192')
    chat.page.get_by_label('Max output').fill('3000')
    chat.page.get_by_role('button', name='Save and select').click()
    chat.ask_and_wait('hello there')
    assert last_chat()['options'] == {'num_predict': 3000}


def test_a_limit_from_the_custom_budget_is_named(open_chat):
    budget = {'contextWindow': 32768, 'defaultMax': 100, 'setContext': False}
    chat = open_chat('ok:1', budget)
    chat.ask_and_wait('hello there')
    message = chat.page.get_by_text('custom token budget for this model')
    assert 'stopped at 100 tokens' in ' '.join(message.inner_text().split())

    chat.page.get_by_role('button', name='Adjust token budget').click()
    chat.page.get_by_label('Custom token budget').uncheck()
    chat.page.get_by_role('button', name='Save and select').click()
    chat.ask_and_wait('and again')
    assert 'num_predict' not in last_chat()['options']
    assert message.count() == 1, 'the new answer has no limit'


# --- Model menu ---


def test_choosing_a_model_switches_provider(open_chat):
    chat = open_chat()
    chat.open_model_menu()
    chat.page.select_option('#provider', 'local')
    chat.page.locator('.model-option', has_text='ok:1').click()
    assert 'ok:1' in chat.page.locator('.model-control-btn').inner_text()
    chat.open_model_menu()
    assert '65.5k' in chat.page.locator('.model-control-footer').inner_text()


def test_unreachable_backend_is_explained_in_plain_words(open_chat):
    chat = open_chat()
    chat.page.route('**/api/models/local', lambda route: route.fulfill(status=500, body=''))
    chat.open_model_menu()
    chat.page.select_option('#provider', 'local')
    message = chat.page.locator('.model-control-menu [role=alert]')
    message.wait_for()
    assert 'JSON' not in message.inner_text()


def test_ejecting_a_model_frees_it_and_keeps_the_menu_open(open_chat):
    chat = open_chat('cold:1')
    chat.ask_and_wait('hello there')
    chat.open_model_menu()
    chat.page.get_by_label('Refresh models').click()
    row = chat.page.locator('.model-option-row', has_text='cold:1')
    row.get_by_text('Loaded · 131,072 context').wait_for()
    assert chat.page.locator('.model-eject').count() == 2, 'only loaded models can be ejected'

    # Its tooltip is showing, and has to go along with the button without an error.
    chat.page.get_by_label('Eject cold:1').hover()
    chat.page.locator('.tooltip.show', has_text='free its memory').wait_for()
    chat.page.wait_for_timeout(300)
    chat.page.get_by_label('Eject cold:1').click()
    chat.page.locator('.toast', has_text='cold:1 ejected').wait_for()
    chat.page.wait_for_function("!document.querySelector('.tooltip')")
    assert received('EJECT')[-1] == 'cold:1'
    assert row.is_visible() and 'Loaded' not in row.inner_text()
    assert chat.page.get_by_label('Eject cold:1').count() == 0
    assert '131.1k' in chat.page.locator('.model-control-footer').inner_text(), 'forgot the context'

    # The fake server never lets go of this one, like a model that is answering.
    chat.page.get_by_label('Eject ok:1').click()
    chat.page.locator('.toast', has_text='ok:1 is still in use').wait_for()
    assert chat.page.get_by_label('Eject ok:1').is_enabled()

    chat.page.route('**/unload', lambda route: route.fulfill(status=502, json={'error': 'No luck'}))
    chat.page.get_by_label('Eject ok:1').click()
    chat.page.locator('.toast', has_text='No luck').wait_for()

    chat.page.locator('.model-control-menu').get_by_text('cold:1').first.click()
    chat.ask_and_wait('hello again')
    chat.open_model_menu()
    assert 'Loaded' in row.inner_text(), 'a question loads it again'


# --- Thinking ---


def options(chat):
    return [text.strip() for text in chat.page.locator('.reasoning-chip').all_inner_texts()]


def chosen(chat):
    return chat.page.locator('.reasoning-chip.active').all_inner_texts()


def choose(chat, name):
    chat.page.locator('.reasoning-chip').get_by_text(name, exact=True).click()


def test_thinking_levels_are_read_on_request_and_remembered(open_chat):
    inspections = len(received('SHOW'))
    chat = open_chat('level:1')
    assert len(received('SHOW')) == inspections, 'contacted Ollama on startup'
    chat.ask_and_wait('hello there')
    assert 'think' not in last_chat()

    chat.open_model_menu()
    assert options(chat) == ['Default', 'Check options']
    choose(chat, 'Check options')
    chat.page.get_by_text('Default (medium)').wait_for()
    assert options(chat) == ['Default (medium)', 'Low', 'Medium', 'High']
    choose(chat, 'High')
    chat.ask_and_wait('hello again')
    assert last_chat()['think'] == 'high'

    chat.load()
    chat.open_model_menu()
    assert chosen(chat) == ['High']
    assert 'High' in chat.page.locator('.model-control-footer').inner_text()
    choose(chat, 'Default (medium)')
    chat.ask_and_wait('back to default')
    assert 'think' not in last_chat()


def test_thinking_is_set_per_model(open_chat):
    chat = open_chat('ok:1')
    chat.open_model_menu()
    choose(chat, 'Check options')
    chat.page.get_by_text('Off', exact=True).wait_for()
    assert options(chat) == ['Default', 'On', 'Off']
    choose(chat, 'Off')
    chat.ask_and_wait('hello there')
    assert last_chat()['think'] is False

    chat.open_model_menu()
    chat.page.get_by_label('Refresh models').click()
    chat.page.locator('.model-option', has_text='slow:1').click()
    chat.open_model_menu()
    assert chosen(chat) == ['Default']


def test_thinking_is_hidden_for_a_model_without_it(open_chat):
    chat = open_chat('plain:1')
    chat.open_model_menu()
    choose(chat, 'Check options')
    chat.page.wait_for_function("!document.querySelector('.reasoning-chip')")
    assert 'None' in chat.page.locator('.model-control-footer').inner_text()


def test_failed_options_check_is_reported(open_chat):
    chat = open_chat('gone:1')
    chat.open_model_menu()
    choose(chat, 'Check options')
    chat.page.locator('.toast', has_text='Cannot inspect').wait_for()
    assert options(chat) == ['Default', 'Check options']


def test_retry_without_thinking_survives_a_reload_and_applies_once(open_chat):
    chat = open_chat('empty:1')
    chat.ask_and_wait('hello there')
    retry = chat.page.get_by_role('button', name='Retry without thinking')
    assert retry.count() == 1

    chat.load()
    chat.open_saved()
    assert retry.count() == 1, 'gone after a reload'
    assert chat.page.get_by_role('button', name='Adjust token budget').count() == 1
    retry.click()
    chat.wait()
    assert last_chat()['think'] is False
    assert 'complete' in chat.answers()[-1]
    assert retry.count() == 0, 'offered on a good answer'

    chat.ask_and_wait('next one')
    assert 'think' not in last_chat()


# --- Connections ---


def panel(chat):
    return chat.page.locator('#connectionsModal').inner_text()


def inspect(chat):
    chat.page.get_by_text('Inspect model').click()
    chat.page.get_by_text('Inspected at').wait_for()


def check_connection(chat):
    chat.page.get_by_text('Test connection').click()
    chat.page.get_by_text('models available').wait_for()


def test_custom_budget_is_saved_and_sent(open_chat):
    chat = open_chat()
    chat.open_connections()
    chat.page.select_option('#connection-profile', 'local')
    check_connection(chat)
    chat.page.fill('#connection-model', 'ok:1')
    inspect(chat)
    chat.page.get_by_text('Custom token budget').click()
    chat.page.get_by_label('Max output').fill('777')
    chat.page.get_by_role('button', name='Save and select').click()
    chat.ask_and_wait('hello there')
    assert last_chat()['options']['num_predict'] == 777


def test_model_cannot_be_changed_while_a_question_runs(open_chat):
    chat = open_chat('slow:1')
    menu = chat.page.locator('.model-control-btn')
    connections = chat.page.locator('[aria-label=Connections]')
    chat.ask('hello there')
    chat.page.wait_for_selector('.bot-message.streaming')
    assert menu.is_disabled() and connections.is_disabled()
    chat.wait()
    assert menu.is_enabled() and connections.is_enabled()


def test_loaded_state_follows_the_server(open_chat):
    def is_loaded():
        text = panel(chat)
        assert 'checked' in text, 'the time of the check is missing'
        return 'Not loaded' not in text

    meter = '[aria-label="Context estimate"]'

    unload_models()
    checks = len(received('PS'))
    chat = open_chat('cold:1')
    assert len(received('PS')) == checks, 'contacted Ollama on startup'

    chat.open_connections()
    assert 'checked' not in panel(chat), 'claims to know before any check'
    inspect(chat)
    assert not is_loaded()
    chat.close_dialog()

    chat.ask_and_wait('hello there')
    assert '131.1k' in chat.page.locator(meter).inner_text()
    chat.open_connections()
    assert is_loaded() and '131,072 context' in panel(chat)
    inspect(chat)
    assert is_loaded(), 'lost by inspecting'
    check_connection(chat)
    chat.close_dialog()
    chat.open_connections()
    assert is_loaded(), 'lost by reopening'

    unload_models()
    inspect(chat)
    chat.page.locator('#connectionsModal', has_text='Not loaded').wait_for()
    assert '131,072 context' not in panel(chat)
    chat.close_dialog()
    assert '131.1k' in chat.page.locator(meter).inner_text(), 'the meter forgot the context'


def test_failed_load_check_keeps_the_last_state(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.page.route('**/running', lambda route: route.fulfill(status=404, body='x'))
    chat.open_connections()
    inspect(chat)
    assert 'Loaded' in panel(chat) and 'Not loaded' not in panel(chat)


# Records what the dialog looks like on every frame: its size and position, what
# is disabled, and its texts apart from the time of the last check.
WATCH_DIALOG = """
() => {
    const dialog = document.querySelector('#connectionsModal .modal-content')
    window.looks = new Set()
    const look = () => {
        const { top, height } = dialog.getBoundingClientRect()
        const texts = [...dialog.querySelectorAll('small, button')].map((el) =>
            el.textContent.trim().replace(/checked.*/, ''))
        const disabled = dialog.querySelectorAll(':disabled').length
        const card = !!dialog.querySelector('.inspection-card')
        looks.add(JSON.stringify([top, height, texts, disabled, card]))
        window.frame = requestAnimationFrame(look)
    }
    look()
}
"""


def test_checking_again_does_not_make_the_dialog_flash(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.open_connections()
    inspect(chat)
    check_connection(chat)
    chat.page.wait_for_timeout(300)

    def slowly(route):
        time.sleep(0.12)
        route.continue_()

    chat.page.route('**/api/models/**', slowly)
    chat.page.mouse.move(5, 5)
    for name in ('Inspect model', 'Test connection'):
        chat.page.evaluate(WATCH_DIALOG)
        chat.page.get_by_role('button', name=name).evaluate('(button) => button.click()')
        chat.page.wait_for_timeout(900)
        looks = chat.page.evaluate('() => { cancelAnimationFrame(frame); return [...looks] }')
        assert len(looks) == 1, name
