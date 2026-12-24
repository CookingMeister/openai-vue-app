"""Images that come with a question."""

import base64
import os
import struct
import zlib

from support import fake_openai, last_chat, received, set_strata_state

THUMBNAILS = '.draft-images img'
SHOWN = '.question-images img'


def png(width=40, height=30, noise=False):
    """A plain picture, or one that cannot be compressed, like a photo."""

    def chunk(kind, data):
        check = zlib.crc32(kind + data)
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', check)

    line = b'\0' + (os.urandom(width * 3) if noise else b'\x20\x60\xa0' * width)
    lines = b''.join(b'\0' + os.urandom(width * 3) for _ in range(height)) if noise else line * height
    size = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    return (
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', size)
        + chunk(b'IDAT', zlib.compress(lines, 1))
        + chunk(b'IEND', b'')
    )


def picture(name='cat.png', data=None, mime_type='image/png'):
    return {'name': name, 'mimeType': mime_type, 'buffer': data or png()}


def pick(chat, *files):
    chat.page.get_by_label('Images for the question').set_input_files(list(files))
    chat.page.locator('.draft-images .preparing').wait_for(state='detached')


# Pastes or drops files as the browser would, which a test cannot do for real.
HAND_OVER = """
([kind, selector, name, type, data, text]) => {
    const transfer = new DataTransfer()
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    transfer.items.add(new File([bytes], name, { type }))
    if (text) transfer.setData('text/plain', text)

    const options = { bubbles: true, cancelable: true }
    const event =
        kind === 'paste'
            ? new ClipboardEvent('paste', { ...options, clipboardData: transfer })
            : new DragEvent(kind, { ...options, dataTransfer: transfer })
    document.querySelector(selector).dispatchEvent(event)
    return event.defaultPrevented
}
"""


def hand_over(chat, kind, selector, name='shot.png', mime_type='image/png', text=''):
    data = base64.b64encode(png()).decode()
    return chat.page.evaluate(HAND_OVER, [kind, selector, name, mime_type, data, text])


SIZE_OF = """
async (data) => {
    const image = new Image()
    image.src = data
    await image.decode()
    return [image.naturalWidth, image.naturalHeight]
}
"""


def test_image_is_sent_shown_saved_and_sent_again(open_chat):
    chat = open_chat('see:1')
    pick(chat, picture())
    assert chat.page.locator(THUMBNAILS).count() == 1
    assert 'about the image' in chat.page.locator('#promptInput').get_attribute('placeholder')
    assert chat.page.locator('#sendBtn').is_disabled(), 'there is no question yet'

    chat.ask_and_wait('What is it?')
    question = last_chat()['messages'][-1]
    assert question['content'] == 'What is it?'
    assert base64.b64decode(question['images'][0]).startswith(b'\x89PNG')
    assert chat.page.locator(THUMBNAILS).count() == 0
    assert chat.page.locator(SHOWN).count() == 1

    chat.load()
    chat.open_saved()
    chat.page.locator(SHOWN).wait_for()
    assert chat.page.locator(SHOWN).evaluate('(image) => image.naturalWidth') == 40

    chat.ask_and_wait('Are you sure?')
    messages = last_chat()['messages']
    assert messages[1]['images'] == question['images']
    assert 'images' not in messages[-1]


def test_openai_gets_the_image_too(open_chat):
    chat = open_chat()
    sent = fake_openai(chat)
    pick(chat, picture(), picture('dog.png'))
    chat.ask_and_wait('What are they?')
    question = sent[0]['input'][-1]
    assert [image[:22] for image in question['images']] == ['data:image/png;base64,'] * 2
    assert question['content'] == 'What are they?'


def test_large_images_are_made_smaller(open_chat):
    chat = open_chat()
    sent = fake_openai(chat)
    pick(chat, picture('wide.png', png(4000, 500)), picture('photo.png', png(1500, 1200, noise=True)))
    chat.ask_and_wait('What are they?')
    wide, photo = sent[0]['input'][-1]['images']

    assert wide.startswith('data:image/png') and chat.page.evaluate(SIZE_OF, wide) == [2048, 256]
    assert photo.startswith('data:image/jpeg') and len(photo) < 1_250_000


def test_images_are_shown_side_by_side_in_a_bubble_that_fits(open_chat):
    chat = open_chat('see:1')
    pick(chat, picture('wide.png', png(1600, 900)), picture('tall.png', png(300, 900)))
    chat.ask_and_wait('What are they?')
    wide, tall = (chat.page.locator(SHOWN).nth(i).bounding_box() for i in range(2))
    bubble = chat.page.locator('.user-message').bounding_box()

    assert abs(wide['width'] / wide['height'] - 16 / 9) < 0.05
    assert abs(tall['height'] - 220) < 2
    assert tall['x'] - wide['x'] - wide['width'] < 10
    assert bubble['x'] + bubble['width'] - tall['x'] - tall['width'] < 20


def test_images_can_be_pasted_and_dropped(open_chat):
    chat = open_chat('see:1')
    thumbnails = chat.page.locator(THUMBNAILS)

    assert hand_over(chat, 'paste', '#promptInput')
    thumbnails.nth(0).wait_for()
    assert not hand_over(chat, 'paste', '#promptInput', text='A\tB'), 'cells are pasted as text'

    assert hand_over(chat, 'dragover', '#chatContainer')
    chat.page.locator('.input-area.is-drop-target').wait_for()
    assert hand_over(chat, 'drop', '#chatContainer')
    thumbnails.nth(1).wait_for()
    assert chat.page.locator('.is-drop-target').count() == 0

    # Would open in place of the app.
    assert hand_over(chat, 'drop', '.chat-sidebar', name='notes.txt', mime_type='text/plain')
    chat.page.locator('.toast', has_text='Only images can be dropped').wait_for()
    assert thumbnails.count() == 2


def test_images_can_be_taken_out_and_are_limited(open_chat):
    chat = open_chat('see:1')
    thumbnails = chat.page.locator(THUMBNAILS)
    pick(chat, *[picture(f'{n}.png') for n in range(8)])
    chat.page.locator('.toast', has_text='up to 6 images').wait_for()
    assert thumbnails.count() == 6

    chat.page.get_by_role('button', name='Remove 0.png').click()
    assert thumbnails.count() == 5
    pick(chat, picture('broken.png', b'not an image'))
    chat.page.locator('.toast', has_text='Could not add broken.png').wait_for()
    assert thumbnails.count() == 5

    chat.page.locator('.new-chat-btn').click()
    assert thumbnails.count() == 0


def test_image_mode_and_images_for_a_question_exclude_each_other(open_chat):
    chat = open_chat()
    pick(chat, picture())
    chat.switch_on('Create image')
    assert chat.page.locator(THUMBNAILS).count() == 0
    pick(chat, picture())
    assert chat.page.locator(THUMBNAILS).count() == 1
    assert chat.page.locator('.pill').count() == 0


def test_model_that_cannot_see_says_so_and_goes_on(open_chat):
    chat = open_chat('ok:1')
    before = len(received('CHAT'))
    pick(chat, picture())
    chat.ask_and_wait('What is it?')
    assert 'cannot see images' in chat.answers()[-1]
    assert len(received('CHAT')) == before

    chat.ask_and_wait('Never mind. Hello there')
    assert chat.answers()[-1] == 'Partial answer complete.'
    messages = last_chat()['messages']
    assert not any('images' in message for message in messages)
    assert 'cannot be shown to you' in messages[1]['content']


def test_strata_gets_the_image_unless_it_cannot_see(open_chat):
    set_strata_state('')
    chat = open_chat('strata-model', provider='strata')
    pick(chat, picture())
    chat.ask_and_wait('What is it?')
    assert chat.answers()[-1] == 'Strata answers.'
    text, image = received('STRATA')[-1]['messages'][-1]['content']
    assert text['text'] == 'What is it?'
    assert image['image_url']['url'].startswith('data:image/png;base64,')

    set_strata_state('no projector')
    try:
        chat.ask_and_wait('Thanks')
        assert chat.answers()[-1] == 'Strata answers.'
        pick(chat, picture())
        chat.ask_and_wait('And this one?')
        assert 'cannot see images' in chat.answers()[-1]
    finally:
        set_strata_state('')


def test_rewritten_question_keeps_its_images_when_the_first_one_is_deleted(open_chat):
    chat = open_chat('see:1')
    pick(chat, picture())
    chat.ask_and_wait('What is it?')
    chat.page.locator('.user-message').hover()
    chat.page.get_by_role('button', name='Edit and resend').click()
    chat.page.get_by_label('Edit message').fill('What colour is it?')
    chat.page.get_by_label('Edit message').press('Enter')
    chat.wait()
    assert last_chat()['messages'][-1]['content'] == 'What colour is it?'
    assert last_chat()['messages'][-1]['images']
    assert len(chat.saved('images')) == 2

    chat.page.locator('.user-action-row').get_by_role('button', name='Previous version').click()
    chat.page.locator('.user-message', has_text='What is it?').wait_for()
    chat.page.get_by_role('button', name='Delete this exchange').click()
    chat.page.locator('#confirmModal .btn-danger').click()
    chat.page.wait_for_timeout(300)
    assert len(chat.saved('images')) == 1

    chat.load()
    chat.open_saved()
    chat.page.locator(SHOWN).wait_for()


def test_image_that_is_gone_is_named(open_chat):
    chat = open_chat('see:1')
    pick(chat, picture())
    chat.ask_and_wait('What is it?')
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
    chat.page.get_by_text('cat.png is no longer stored').wait_for()
    chat.ask_and_wait('Are you sure?')
    assert 'cannot be shown to you' in last_chat()['messages'][1]['content']
