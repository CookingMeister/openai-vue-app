"""Dialogs, pop-ups, spacing and colours."""

import re

import pytest
from support import (
    WATCH_STATUS,
    add_document,
    answer_slowly,
    fake_embeddings,
    fake_openai,
    openai_answer,
)

RED = 'rgb(240, 117, 128)'
PANEL = 'rgb(31, 41, 55)'
BORDER = 'rgb(75, 85, 99)'

STYLE = """
(element) => {
    const style = getComputedStyle(element)
    return [style.color, style.backgroundColor, style.borderTopWidth]
}
"""


def style(chat, selector):
    return chat.page.locator(selector).first.evaluate(STYLE)


def contrast(one, other):
    """The WCAG contrast ratio of two CSS colours."""

    def luminance(colour):
        parts = [int(part) / 255 for part in re.findall(r'\d+', colour)[:3]]
        linear = [p / 12.92 if p <= 0.03928 else ((p + 0.055) / 1.055) ** 2.4 for p in parts]
        return sum(weight * p for weight, p in zip((0.2126, 0.7152, 0.0722), linear))

    darker, lighter = sorted((luminance(one), luminance(other)))
    return (lighter + 0.05) / (darker + 0.05)


# --- Dialogs ---


def test_escape_closes_only_the_top_dialog(open_chat):
    chat = open_chat()
    fake_embeddings(chat)
    add_document(chat)
    chat.page.locator('[aria-label="RAG Settings"]').click()
    chat.page.locator('#ragSettingsModal .bi-trash').click()
    chat.page.wait_for_selector('#confirmModal')
    chat.close_dialog()
    assert chat.page.locator('#confirmModal').count() == 0
    assert chat.page.locator('#ragSettingsModal').count() == 1


def test_dialogs_start_on_the_first_field_and_confirmations_on_cancel(open_chat):
    chat = open_chat('ok:1')

    def focused():
        chat.page.wait_for_timeout(250)
        return chat.page.evaluate(
            '() => document.activeElement.id || document.activeElement.textContent.trim()'
        )

    for dialog, field in (('RAG Settings', 'embeddingProvider'), ('Connections', 'connection-profile')):
        chat.page.locator(f'[aria-label="{dialog}"]').first.click()
        assert focused() == field
        chat.close_dialog()

    fake_embeddings(chat)
    add_document(chat)
    chat.page.locator('[aria-label="RAG Settings"]').click()
    chat.page.get_by_role('button', name='Delete all embeddings').click()
    assert focused() == 'Cancel'
    chat.page.keyboard.press('Enter')
    chat.page.wait_for_timeout(250)
    assert chat.page.locator('#confirmModal').count() == 0
    assert '1/1' in chat.page.locator('#docStatus').inner_text(), 'Enter deleted them'


def test_keyboard_stays_inside_a_dialog(open_chat):
    chat = open_chat('ok:1')
    chat.open_connections()
    text = chat.page.locator('#connectionsModal .form-text').last

    for key in ('Tab', 'Shift+Tab'):
        # Puts the focus on the dialog itself.
        text.click()
        for _ in range(15):
            chat.page.keyboard.press(key)
            assert chat.page.evaluate(
                "() => !!document.activeElement.closest('#connectionsModal')"
            ), key


def test_delete_button_is_outlined(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.page.locator('.bot-message').last.hover()
    chat.page.locator('.bot-message .bi-trash').last.click()
    chat.page.mouse.move(5, 890)
    chat.page.wait_for_timeout(500)
    assert style(chat, '#confirmModal .btn-danger') == [RED, PANEL, '1px']


# --- Pop-ups ---


def test_popups_are_outlined_readable_and_can_be_closed(open_chat):
    chat = open_chat('ok:1')
    chat.page.evaluate("""
        async () => {
            const { useToasts } = await import('/src/composables/useToasts.js')
            for (const type of ['success', 'warning', 'info', 'error']) {
                useToasts().showToast(`A message of type ${type}`, { type, autohide: false })
            }
        }
    """)
    popups = chat.page.locator('.toast')
    popups.nth(3).wait_for()
    chat.page.wait_for_timeout(300)

    colours = set()
    for i in range(4):
        colour, background, border = popups.nth(i).evaluate(STYLE)
        assert (background, border) == (PANEL, '1px')
        assert contrast(colour, background) >= 4.5
        colours.add(colour)
    assert len(colours) == 4 and RED in colours

    chat.page.locator('.toast .btn-close').first.click()
    chat.page.wait_for_timeout(200)
    assert popups.count() == 3


# --- Model menu ---


def test_model_menu_is_lined_up_and_spaced(open_chat):
    chat = open_chat('ok:1')
    chat.open_model_menu()
    menu = chat.page.locator('.model-control-menu')
    button = chat.page.locator('.model-control-connections')

    def box(selector):
        return chat.page.locator(selector).first.bounding_box()

    def gap(above, below):
        return below['y'] - above['y'] - above['height']

    heading = menu.get_by_text('Models', exact=True).bounding_box()
    provider, note = box('#provider'), box('.model-control-note')
    connections = button.bounding_box()
    others = ('.model-control-section-title', '.model-option', '.model-stat-card')

    assert gap(box('.model-control-title'), box('.model-control-meta')) >= 4
    assert gap(provider, note) >= 5
    assert gap(note, connections) >= 8
    assert gap(connections, heading) >= 20
    left = [item['x'] for item in (provider, note, connections, heading, *map(box, others))]
    assert max(left) - min(left) < 0.1, left
    assert left[0] - menu.bounding_box()['x'] >= 12
    assert menu.evaluate('(menu) => menu.scrollHeight <= menu.clientHeight')
    assert button.evaluate('(b) => getComputedStyle(b).borderTopColor') == BORDER

    button.click()
    chat.page.locator('#connectionsModal').wait_for()
    assert not menu.is_visible()


# --- Answers ---


def test_links_are_readable(open_chat):
    chat = open_chat()
    text = 'See the [guide](https://example.com/a) and [`ref`](https://example.com/b).'
    fake_openai(chat, openai_answer(text))
    chat.ask_and_wait('hello there')
    links = chat.page.locator('.bot-message a')
    code = links.locator('code')

    def colour(element):
        return element.evaluate('(element) => getComputedStyle(element).color')

    normal = colour(links.first)
    assert contrast(normal, PANEL) >= 4.5
    assert colour(code) == normal, 'code in a link does not look like one'
    background = code.evaluate('(element) => getComputedStyle(element).backgroundColor')
    assert contrast(normal, background) >= 4.5

    links.first.hover()
    assert colour(links.first) != normal
    assert contrast(colour(links.first), PANEL) >= 4.5


def test_progress_is_shown_only_in_the_footer(open_chat):
    chat = open_chat('slow:1')
    chat.page.evaluate(WATCH_STATUS)
    chat.ask('hello there')
    waiting = chat.page.locator('.bot-message.streaming .message-content', has=dots(chat))
    assert waiting.inner_text().strip() == ''
    chat.wait()
    assert 'Ollama is thinking' in chat.status_history()
    assert chat.page.locator('#statusText').get_attribute('role') == 'status'


def test_status_says_what_is_happening_with_openai_too(open_chat):
    chat = open_chat()
    trouble = chat.page.locator('#connectionStatus')
    assert trouble.count() == 0, 'nothing is wrong before the first question'

    answer_slowly(chat, lines=20, pause=50)
    chat.ask('hello there')
    chat.page.get_by_text('Line 3', exact=True).wait_for()
    assert chat.page.locator('#statusText').inner_text() == 'Receiving answer from OpenAI'
    chat.wait()
    assert chat.page.locator('#statusText').inner_text() == 'Response completed'
    assert trouble.count() == 0


def test_missing_server_is_shown_in_the_header(open_chat):
    chat = open_chat()
    chat.page.route('**/api/models', lambda route: route.abort())
    chat.page.reload()
    chat.page.locator('#connectionStatus', has_text='Cannot reach the server').wait_for()


def dots(chat):
    return chat.page.locator('.typing-dots')


def test_stats_panel_stays_inside_the_chat(open_chat):
    chat = open_chat('ok:1')
    stats = chat.page.locator('.stats-popover')

    def open_stats():
        chat.page.locator('.bot-message').last.hover()
        chat.page.locator('[data-stats-trigger]').last.click()
        chat.page.wait_for_timeout(200)
        text = stats.inner_text()
        for expected in (
            'Prompt tokens / sec',
            '400.0',
            '30.0',
            'Time to first text',
            'Model load',
        ):
            assert expected in text
        inner, outer = stats.bounding_box(), chat.page.locator('#chatContainer').bounding_box()
        assert inner['x'] >= outer['x'] and inner['y'] >= outer['y']
        assert inner['y'] + inner['height'] <= outer['y'] + outer['height']

    chat.ask_and_wait('hello there')
    open_stats()
    chat.load()
    chat.open_saved()
    open_stats()

    for i in range(6):
        chat.ask_and_wait(f'more {i}')
    open_stats()
    assert chat.page.locator('.stats-popover.below').count() == 0, 'should open upwards here'

    chat.page.mouse.click(900, 20)
    chat.page.set_viewport_size({'width': 1000, 'height': 480})
    chat.page.wait_for_timeout(300)
    open_stats()


def test_failed_answer_has_stats_too(open_chat):
    chat = open_chat('empty:1')
    chat.ask_and_wait('hello there')
    assert chat.page.locator('[data-stats-trigger]').count() == 1


def test_stats_tooltip_does_not_cover_the_panel(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    trigger = chat.page.locator('[data-stats-trigger]').last
    tooltip = chat.page.locator('.tooltip.show')

    chat.page.locator('.bot-message').last.hover()
    trigger.hover()
    tooltip.wait_for()
    trigger.click()
    chat.page.wait_for_timeout(400)
    box = trigger.bounding_box()
    chat.page.mouse.move(box['x'] + 3, box['y'] + 3)
    chat.page.wait_for_timeout(400)
    assert chat.page.locator('.stats-popover').count() == 1
    assert tooltip.count() == 0

    trigger.click()
    chat.page.mouse.move(900, 500)
    chat.page.wait_for_timeout(300)
    trigger.hover()
    tooltip.wait_for()


# --- Export ---


def exported(chat, button):
    with chat.page.expect_download() as download:
        button.click()
    return download.value.suggested_filename, download.value.path().read_text()


def test_chat_is_exported_from_the_header_and_from_its_menu(open_chat):
    chat = open_chat()
    export = chat.page.locator('header [aria-label="Export as Markdown"]')
    assert export.is_disabled(), 'there is no chat yet'

    fake_openai(chat, openai_answer('First **answer**'))
    chat.ask_and_wait('hello there')
    name, text = exported(chat, export)
    assert name == 'A-title.md'
    assert text.startswith('# A title\n')
    assert '## You\n\nhello there\n\n## Assistant (gpt)\n\nFirst **answer**\n' in text

    chat.page.set_viewport_size({'width': 360, 'height': 700})
    box = export.bounding_box()
    assert box['x'] + box['width'] <= 360, 'off the edge of a phone'
    chat.page.set_viewport_size({'width': 1300, 'height': 900})

    # Another chat than the one that is open.
    chat.page.locator('.sidebar-toggle-btn').click()
    chat.page.locator('.new-chat-btn').click()
    assert export.is_disabled()
    chat.page.wait_for_timeout(350)
    chat.page.locator('.conversation-item').hover()
    chat.page.locator('.conversation-menu-btn').click()
    item = chat.page.locator('.dropdown-item', has_text='Export as Markdown')
    assert exported(chat, item) == (name, text)


# --- An empty chat ---


def test_an_empty_chat_is_empty(open_chat):
    chat = open_chat()
    opening = chat.page.get_by_role('heading', name='What can I help with?')
    meter = chat.page.locator('.context-widget-text')
    opening.wait_for()
    assert chat.page.locator('#messageCount').count() == 0
    # The system prompt alone, without what is kept for the answer.
    used, window = meter.inner_text().split('/')
    assert int(used) < 1000 and window.strip() == '1.05M'

    fake_openai(chat)
    chat.ask_and_wait('hello there')
    assert opening.count() == 0
    assert chat.page.locator('#messageCount').inner_text() == '2 messages'
    chat.page.locator('.new-chat-btn').click()
    opening.wait_for()


def test_send_keeps_its_colour(open_chat):
    chat = open_chat('ok:1')
    colour = "() => getComputedStyle(document.querySelector('#sendBtn')).backgroundColor"
    disabled = chat.page.evaluate(colour)
    chat.page.fill('#promptInput', 'hello')
    chat.page.wait_for_timeout(400)
    assert chat.page.evaluate(colour) == disabled


def test_all_embeddings_are_deleted_where_they_are_listed(open_chat):
    chat = open_chat('ok:1')
    chat.page.locator('[aria-label="RAG Settings"]').click()
    delete = chat.page.get_by_role('button', name='Delete all embeddings')
    assert delete.count() == 0, 'there are none'
    chat.close_dialog()

    fake_embeddings(chat)
    add_document(chat)
    chat.page.locator('[aria-label="RAG Settings"]').click()
    delete.click()
    chat.page.locator('#confirmModal .btn-danger').click()
    chat.page.locator('#ragSettingsModal', has_text='No embedded documents yet').wait_for()
    assert chat.page.locator('#docStatus').inner_text().strip() == ''


# --- Sidebar ---


def test_sidebar_stays_as_it_was_left_on_a_wide_screen(open_chat):
    chat = open_chat('ok:1')
    chats = chat.page.locator('.sidebar-list')
    assert not chats.is_visible(), 'closed until it is opened once'

    chat.ask_and_wait('hello there')
    chat.open_saved()
    assert chats.is_visible(), 'opening a chat closed it'
    chat.page.locator('.new-chat-btn').click()
    assert chats.is_visible(), 'a new chat closed it'

    chat.load()
    assert chats.is_visible()
    chat.page.locator('.sidebar-toggle-btn').click()
    chat.load()
    assert not chats.is_visible()


def test_sidebar_makes_way_for_the_chat_on_a_phone(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.page.locator('.sidebar-toggle-btn').click()

    chat.page.set_viewport_size({'width': 390, 'height': 800})
    chats = chat.page.locator('.sidebar-list')
    chats.wait_for(state='hidden')
    chat.open_saved()
    assert not chats.is_visible()

    # Closing it there does not change how it was left on the wide screen.
    chat.page.set_viewport_size({'width': 1300, 'height': 900})
    chats.wait_for()


# --- Keyboard and screen readers ---

# An icon alone is read out as nothing, or as a character of the icon font.
BUTTONS_WITHOUT_A_NAME = """
() => [...document.querySelectorAll('button')]
    .filter((button) => !button.ariaLabel && !/[a-z]/i.test(button.innerText + button.textContent))
    .map((button) => button.outerHTML)
"""


def test_every_button_has_a_name(open_chat):
    chat = open_chat()
    fake_openai(chat, openai_answer('Try this:\n\n```js\nlet a = 1\n```'))
    chat.ask_and_wait('hello there')
    chat.page.locator('.sidebar-toggle-btn').click()
    chat.page.locator('.copy-btn').wait_for()
    assert chat.page.evaluate(BUTTONS_WITHOUT_A_NAME) == []


def test_menu_of_a_chat_shows_when_the_keyboard_reaches_it(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    chat.page.locator('.new-chat-btn').click()
    chat.page.locator('.sidebar-toggle-btn').click()
    menu = chat.page.locator('.conversation-menu-btn')
    chat.page.locator('.conversation-main').focus()
    assert menu.evaluate('(button) => getComputedStyle(button).opacity') == '0'

    chat.page.keyboard.press('Tab')
    chat.page.wait_for_timeout(300)
    assert menu.evaluate('(button) => getComputedStyle(button).opacity') == '1'
    assert menu.get_attribute('aria-label') == 'Actions for Fake title'


# --- Headings ---


def test_headings_stay_close_to_the_text(open_chat):
    chat = open_chat()
    levels = range(1, 7)
    fake_openai(chat, openai_answer('\n\n'.join(f'{"#" * n} Level {n}' for n in levels) + '\n\nText'))
    chat.ask_and_wait('hello there')

    def size(selector):
        element = chat.page.locator(f'.bot-message .message-content {selector}').first
        return element.evaluate('(element) => parseFloat(getComputedStyle(element).fontSize)')

    sizes = [size(f'h{n}') for n in levels]
    assert sizes == sorted(sizes, reverse=True) and len(set(sizes[:4])) == 4
    assert max(sizes) <= 20 and min(sizes) > size('p')


# --- Tables ---

TABLES = """
| Item | Qty | Price |
|:---|---:|:---:|
| **Bolt** | 12 | 1.50 |
| Washer | 1400 | 0.05 |

| Model | Context | Size | Quantization | Prompt speed | Thinking levels |
|---|---|---|---|---|---|
| qwen4-q5 | 262,144 | 41 GB | Q5_K_M | 2,100 tok/s | off, low, high, xhigh |
"""


def test_table_titles_stand_out_and_line_up_with_their_columns(open_chat):
    chat = open_chat()
    fake_openai(chat, openai_answer(TABLES))
    chat.ask_and_wait('compare them')
    title, cell = style(chat, '.message-content th'), style(chat, '.message-content td')
    assert title[0] != cell[0] and title[1] != cell[1]
    assert contrast(cell[0], PANEL) > 7

    align = '(cells) => cells.slice(0, 3).map((cell) => getComputedStyle(cell).textAlign)'
    for cells in ('th', 'td'):
        found = chat.page.locator(f'.message-content {cells}').evaluate_all(align)
        assert [side.replace('-webkit-', '') for side in found][1:] == ['right', 'center']


def test_a_table_can_be_copied(open_chat):
    chat = open_chat()
    chat.context.grant_permissions(['clipboard-read', 'clipboard-write'])
    table = '| Path | `Count` |\n|---|---:|\n| **a**<br>b | 1,400 |\n| [c](https://x.y) | <i> |'
    fake_openai(chat, openai_answer(f'{table}\n\nText\n\n{TABLES}'))
    chat.ask_and_wait('compare them')
    copy = chat.page.get_by_role('button', name='Copy table')
    assert copy.count() == 3
    copy.first.click()
    chat.page.locator('.toast', has_text='Table copied').wait_for()

    text, html = chat.page.evaluate("""
        async () => {
            const [item] = await navigator.clipboard.read()
            const read = async (type) => (await item.getType(type)).text()
            return [await read('text/plain'), await read('text/html')]
        }
    """)
    assert text.splitlines() == [
        '| Path | Count |',
        '| ---- | ----: |',
        '| a b  | 1,400 |',
        '| c    |   <i> |',
    ]
    assert '<table' in html and '<strong>a</strong>' in html and 'button' not in html

    # Stays under the edge of a wide table, also when that is scrolled.
    chat.page.set_viewport_size({'width': 375, 'height': 750})
    wide = chat.page.locator('.table-scroll').last
    wide.evaluate('(box) => { box.scrollLeft = 200 }')
    box, button = wide.bounding_box(), copy.last.bounding_box()
    assert button['y'] >= box['y'] + box['height'] - 1
    assert abs(button['x'] + button['width'] - box['x'] - box['width']) < 1


def test_a_table_is_copied_with_tabs_where_only_text_can_be_copied(open_chat):
    chat = open_chat()
    chat.context.grant_permissions(['clipboard-read', 'clipboard-write'])
    fake_openai(chat, openai_answer(TABLES))
    chat.ask_and_wait('compare them')
    chat.page.evaluate('() => { delete window.ClipboardItem }')
    chat.page.get_by_role('button', name='Copy table').first.click()
    chat.page.locator('.toast', has_text='Table copied').wait_for()
    text = chat.page.evaluate('() => navigator.clipboard.readText()')
    assert text.splitlines() == ['Item\tQty\tPrice', 'Bolt\t12\t1.50', 'Washer\t1400\t0.05']


def test_a_table_gets_its_button_when_it_is_complete(open_chat):
    chat = open_chat()
    answer_slowly(chat, lines=40, pause=50)
    chat.page.evaluate("""
        () => {
            const send = window.fetch
            window.fetch = async (url, options) => {
                const response = await send(url, options)
                if (!String(url).endsWith('/api/chat')) return response
                const line = 'Line 1\\\\n'
                const table = '| A |\\\\n|---|\\\\n| 1 |\\\\n\\\\n'
                const parts = response.body
                    .pipeThrough(new TextDecoderStream())
                    .pipeThrough(new TransformStream({
                        transform: (text, out) => out.enqueue(text.replace(line, table + line)),
                    }))
                    .pipeThrough(new TextEncoderStream())
                return new Response(parts)
            }
        }
    """)
    chat.ask('hello there')
    chat.page.locator('.bot-message.streaming .table-block .copy-btn').wait_for()
    chat.wait()
    assert chat.page.get_by_role('button', name='Copy table').count() == 1


def test_only_a_wide_table_scrolls_on_a_phone(open_chat):
    chat = open_chat()
    fake_openai(chat, openai_answer(TABLES))
    chat.page.set_viewport_size({'width': 375, 'height': 750})
    chat.ask_and_wait('compare them')
    boxes = chat.page.locator('.table-scroll').evaluate_all(
        """(boxes) => boxes.map((box) => {
            const bubble = box.closest('.message-bubble').getBoundingClientRect()
            return [box.scrollWidth > box.clientWidth, box.getBoundingClientRect().right <= bubble.right]
        })"""
    )
    assert boxes == [[False, True], [True, True]]


# --- Message box on a phone ---

@pytest.mark.parametrize('width', [360, 575])
def test_the_message_box_has_room_for_text_on_a_phone(open_chat, width):
    chat = open_chat()
    chat.page.set_viewport_size({'width': width, 'height': 700})
    area = chat.page.locator('.input-area').bounding_box()
    text = chat.page.locator('#promptInput').bounding_box()
    plus = chat.page.get_by_label('Open control actions').bounding_box()
    send = chat.page.get_by_role('button', name='Send').bounding_box()

    assert text['width'] > area['width'] * 0.8
    assert text['y'] + text['height'] <= min(plus['y'], send['y'])
    assert abs((plus['y'] + plus['height'] / 2) - (send['y'] + send['height'] / 2)) < 2
    assert send['x'] + send['width'] <= area['x'] + area['width']

    fits = '(box) => box.scrollHeight <= box.clientHeight'
    assert chat.page.locator('#promptInput').evaluate(fits), 'the hint is cut off'

    # A mode adds a pill next to the plus button.
    for mode in ('Web Search', 'Create image'):
        chat.page.get_by_label('Open control actions').click()
        chat.page.locator('.dropdown-item', has_text=mode).click()
        chat.page.locator('.mode-pills .pill').wait_for()
        for part in ('#promptInput', '.mode-pills .pill', '.context-widget', 'button:has-text("Send")'):
            box = chat.page.locator(f'.input-area {part}').first.bounding_box()
            assert box['x'] >= area['x'], part
            assert box['x'] + box['width'] <= area['x'] + area['width'], part
        assert chat.page.locator('#promptInput').evaluate(fits), 'the hint is cut off'


def test_buttons_under_an_edited_prompt_can_be_read(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    accent = style(chat, '.user-message')[1]
    chat.page.locator('.user-message').hover()
    chat.page.locator('.user-actions .bi-pencil').click()
    chat.page.wait_for_timeout(500)
    bubble = style(chat, '.user-message')[1]
    cancel, _, _ = style(chat, '.edit-prompt-box .btn-outline-secondary')
    label, send, _ = style(chat, '.edit-prompt-box .btn-primary')
    assert contrast(cancel, bubble) >= 4.5
    assert contrast(label, send) >= 4.5
    assert contrast(send, bubble) >= 2.5

    chat.page.get_by_role('button', name='Cancel').click()
    assert style(chat, '.user-message')[1] == accent
