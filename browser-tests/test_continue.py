"""Going on with an answer that was cut off."""

from support import answer_slowly, last_chat, sse

START = 'Here it is:\n\n```js\nconst total = prices.reduce((sum, price) =>'
REST = ' sum + price, 0)\n```\n\nThat is all.'


def part(text, is_cut):
    response = {
        'id': 'r',
        'model': 'gpt',
        'output': [],
        'usage': {'input_tokens': 50, 'output_tokens': 5},
        **({'incomplete_details': {'reason': 'max_output_tokens'}} if is_cut else {}),
    }
    kind = 'response.incomplete' if is_cut else 'response.completed'
    delta = {'type': 'response.output_text.delta', 'delta': text}
    return sse(delta, {'type': kind, 'response': response})


def answer_in_parts(chat, *bodies):
    """Answers each request with the next of these. Returns the requests."""
    requests = []

    def answer(route):
        requests.append(route.request.post_data_json)
        route.fulfill(body=bodies[len(requests) - 1], content_type='text/event-stream')

    chat.page.route('**/api/chat', answer)
    chat.page.route('**/api/title', lambda route: route.fulfill(json={'title': 'A title'}))
    return requests


def test_cut_off_answer_goes_on_in_place(open_chat):
    chat = open_chat()
    repeated = 'const total = prices.reduce((sum, price) =>'
    sent = answer_in_parts(chat, part(START, True), part(f'```js\n{repeated}{REST}', False))
    chat.ask_and_wait('Add up the prices')
    chat.load()
    chat.open_saved()
    more = chat.page.get_by_role('button', name='Continue')
    more.click()
    chat.wait()

    assert more.count() == 0
    assert chat.page.locator('.bot-message').count() == 1
    assert chat.page.locator('.bot-message pre').count() == 1
    assert chat.page.locator('.bot-message pre').inner_text().strip() == f'{repeated} sum + price, 0)'
    assert chat.page.locator('.bot-message .text-warning').count() == 0

    question, answer, ask = sent[1]['input']
    assert question['content'] == 'Add up the prices' and answer['content'] == START
    assert ask['role'] == 'user' and repeated in ask['content']

    # Saved as one answer, without the request to go on.
    chat.page.wait_for_timeout(300)
    nodes = chat.saved()[0]['tree']['nodes']
    assert [node['content'] for node in nodes] == ['Add up the prices', START + REST]
    chat.page.get_by_role('button', name='Response stats').click()
    assert '100' in chat.page.locator('.stats-popover').inner_text()


def test_only_the_last_answer_can_go_on(open_chat):
    chat = open_chat()
    answer_in_parts(chat, part('Cut off', True), part('Fine.', False))
    more = chat.page.get_by_role('button', name='Continue')
    chat.ask_and_wait('first question')
    assert more.count() == 1
    chat.ask_and_wait('second question')
    assert more.count() == 0


def test_a_failed_continuation_keeps_the_answer(open_chat):
    chat = open_chat('midfail:1')
    more = chat.page.get_by_role('button', name='Continue')
    chat.ask_and_wait('hello there')
    assert 'Partial answer' in chat.answers()[0]
    chat.use_model('fail:1')
    chat.load()
    chat.open_saved()
    more.click()
    chat.wait()
    assert 'Partial answer' in chat.answers()[0] and 'Error' in chat.answers()[0]

    chat.use_model('ok:1')
    chat.load()
    chat.open_saved()
    more.click()
    chat.wait()
    assert chat.answers() == ['Partial answer complete.']
    assert 'repeating exactly' in last_chat()['messages'][-1]['content']
    assert 'think' not in last_chat(), 'goes on with the same thinking as before'


def test_thinking_can_be_left_out_if_it_used_up_the_limit(open_chat):
    chat = open_chat('midfail:1')
    chat.ask_and_wait('hello there')
    chat.use_model('empty:1')
    chat.load()
    chat.open_saved()
    chat.page.get_by_role('button', name='Continue', exact=True).click()
    chat.wait()
    assert 'thinking but no answer' in chat.answers()[0]

    chat.page.get_by_role('button', name='Continue without thinking').click()
    chat.wait()
    assert last_chat()['think'] is False
    assert chat.answers() == ['Partial answer complete.']
    assert chat.page.locator('.bot-message').count() == 1


def test_an_answer_goes_on_after_the_page_was_closed(open_chat):
    chat = open_chat()
    answer_slowly(chat, lines=200, pause=50)
    chat.ask('hello there')
    chat.page.wait_for_timeout(4000)
    chat.load()
    chat.open_saved()
    answer_in_parts(chat, part('And the end.', False))
    chat.page.get_by_role('button', name='Continue').click()
    chat.wait()
    answer = chat.answers()[0]
    assert 'Line 30' in answer and answer.endswith('And the end.')
    assert 'not finished' not in answer
