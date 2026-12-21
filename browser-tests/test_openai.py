"""What only OpenAI models do. Their requests are answered in the browser."""

import json

from support import SOME_TEXT, fake_openai, sse

# The smallest valid PNG.
PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
GENERATE = '**/api/image/generate-image'


def ask(chat, *events):
    fake_openai(chat, sse(*events))
    chat.ask_and_wait('hello there')
    return chat.page.locator('.bot-message').last.inner_text()


def test_failed_response_is_reported(open_chat):
    error = {'message': 'model overloaded'}
    answer = ask(open_chat(), {'type': 'response.failed', 'response': {'error': error}})
    assert 'model overloaded' in answer


def test_error_event_is_reported_beside_the_text(open_chat):
    answer = ask(open_chat(), SOME_TEXT, {'type': 'error', 'message': 'server exploded'})
    assert 'server exploded' in answer and 'Some text' in answer


def test_dropped_connection_is_reported(open_chat):
    answer = ask(open_chat(), SOME_TEXT)
    assert 'Error' in answer and 'Some text' in answer


def test_answer_cut_off_by_the_limit_says_so(open_chat):
    response = {
        'id': 'r',
        'model': 'g',
        'output': [],
        'max_output_tokens': 9,
        'incomplete_details': {'reason': 'max_output_tokens'},
        'usage': {'input_tokens': 5, 'output_tokens': 9},
    }
    answer = ask(open_chat(), SOME_TEXT, {'type': 'response.incomplete', 'response': response})
    assert 'incomplete' in answer
    assert 'Ollama' not in answer


def test_ollama_thinking_setting_is_not_sent(open_chat):
    chat = open_chat()
    sent = fake_openai(chat)
    chat.ask_and_wait('hello there')
    assert 'think' not in sent[0]
    chat.open_model_menu()
    assert chat.page.get_by_text('Check options').count() == 0


# --- Images ---


def ask_for_image(chat):
    chat.switch_on('Create image')
    chat.ask('a red cat')


def test_image_is_saved_with_its_chat(open_chat):
    chat = open_chat()
    chat.page.route(GENERATE, lambda route: route.fulfill(json={'b64_json': PICTURE}))
    ask_for_image(chat)
    chat.page.wait_for_selector('.chat-image')
    chat.page.wait_for_timeout(300)
    assert chat.saved('images')[0]['conversationId'] == chat.saved()[0]['id']


def test_image_is_kept_when_another_chat_is_opened_meanwhile(open_chat):
    chat = open_chat()
    fake_openai(chat)
    held = []
    chat.page.route(GENERATE, held.append)
    chat.ask_and_wait('old chat')
    chat.page.locator('.new-chat-btn').click()
    ask_for_image(chat)
    chat.page.wait_for_timeout(200)
    chat.open_saved()
    held[0].fulfill(json={'b64_json': PICTURE})
    chat.page.wait_for_timeout(500)
    nodes = [node for saved in chat.saved() for node in saved['tree']['nodes']]
    assert any(node.get('image') for node in nodes)


def test_failed_image_is_never_sent_as_an_answer(open_chat):
    chat = open_chat()
    sent = fake_openai(chat)
    chat.page.route(GENERATE, lambda route: route.fulfill(status=500, json={'error': 'nope'}))
    ask_for_image(chat)
    chat.page.wait_for_timeout(500)
    chat.page.locator('.pill .close').click()
    chat.ask_and_wait('thanks anyway')
    chat.load()
    chat.open_saved()
    chat.ask_and_wait('next one')
    assert 'nope' not in json.dumps(sent[-1]['input'])


def test_image_that_is_gone_is_not_an_empty_bubble(open_chat):
    chat = open_chat()
    chat.page.route(GENERATE, lambda route: route.fulfill(json={'b64_json': PICTURE}))
    ask_for_image(chat)
    chat.page.wait_for_selector('.chat-image')
    chat.page.wait_for_timeout(300)
    chat.page.evaluate("""
        async () => {
            const open = indexedDB.open('PLBChatDB')
            await new Promise((resolve) => { open.onsuccess = resolve })
            const change = open.result.transaction('images', 'readwrite')
            change.objectStore('images').clear()
            await new Promise((resolve) => { change.oncomplete = resolve })
        }
    """)
    chat.load()
    chat.open_saved()
    assert chat.answers()[0]


def test_next_prompt_changes_the_image_picked_for_editing(open_chat):
    chat = open_chat()
    sent = []

    def edited(route):
        sent.append(route.request.post_data_buffer)
        route.fulfill(json={'b64_json': PICTURE})

    chat.page.route(GENERATE, lambda route: route.fulfill(json={'b64_json': PICTURE}))
    chat.page.route('**/api/image/edit-image', edited)
    ask_for_image(chat)
    chat.page.get_by_role('button', name='Edit image', exact=True).click()
    assert chat.page.locator('.chat-image.is-editing').count() == 1
    assert 'Describe the change' in chat.page.locator('.message-input').get_attribute('placeholder')

    chat.ask('make it blue')
    chat.page.locator('.chat-image').nth(1).wait_for()
    assert len(sent) == 1 and b'make it blue' in sent[0]
    assert chat.page.locator('.user-message').last.inner_text() == 'Edit image: make it blue'
    chat.page.locator('.chat-image.is-editing').wait_for(state='detached')


def test_image_has_stats_that_are_saved_and_buttons_within_the_picture(open_chat):
    usage = {'input_tokens': 12, 'output_tokens': 345, 'input_tokens_details': {'image_tokens': 0}}
    image = {'b64_json': PICTURE, 'model': 'gpt-image-x', 'size': '1536x864', 'quality': 'low', 'usage': usage}
    chat = open_chat()
    chat.page.route(GENERATE, lambda route: route.fulfill(json=image))
    chat.switch_on('Create image')
    chat.ask('a red cat on a fence, with a caption that is long enough to fill the line')
    chat.page.wait_for_selector('.chat-image')

    picture = chat.page.locator('.chat-image').bounding_box()
    button = chat.page.locator('.img-download-btn').last.bounding_box()
    space = picture['x'] + picture['width'] - button['x'] - button['width']
    assert 7 <= space <= 9

    for _ in range(2):
        chat.page.get_by_role('button', name='Response stats').click()
        text = chat.page.locator('.stats-popover').inner_text()
        assert '1536 × 864' in text and 'Low' in text and '345' in text
        assert 'Tokens / sec' not in text
        chat.page.wait_for_timeout(300)
        chat.load()
        chat.open_saved()
        chat.page.wait_for_selector('.chat-image')
