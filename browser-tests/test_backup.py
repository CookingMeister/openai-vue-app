"""Saving everything to a file, and adding a file to what is there."""

import gzip
import json

from support import attach_file, fake_openai, last_chat
from test_question_images import SHOWN, pick, picture


def open_dialog(chat):
    chat.page.get_by_role('button', name='Backup and restore').click()
    chat.page.locator('#backupModal').wait_for()


def save(chat, folder, name='backup.jsonl.gz'):
    open_dialog(chat)
    with chat.page.expect_download() as download:
        chat.page.get_by_role('button', name='Save a backup').click()
    assert download.value.suggested_filename.startswith('vue-ai-app-backup-20')
    path = folder / name
    download.value.save_as(path)
    chat.page.get_by_text('Saved to your downloads').wait_for()
    chat.close_dialog()
    return path


def choose(chat, path):
    chat.page.get_by_label('Backup file').set_input_files(path)


def restore(chat, path):
    """Returns what the dialog says about it."""
    open_dialog(chat)
    choose(chat, path)
    chat.page.get_by_role('button', name='Restore', exact=True).click()
    result = chat.page.locator('#backupModal .result')
    result.wait_for()
    text = result.inner_text()
    chat.close_dialog()
    return text


def add_persona(chat):
    persona = [{'id': 'pirate', 'name': 'Pirate', 'prompt': 'Talk like a pirate.', 'sampling': {}}]
    chat.page.evaluate("(p) => { localStorage['chatApp.personas'] = JSON.stringify(p) }", persona)
    chat.load()


def test_a_backup_brings_everything_to_another_browser(open_chat, tmp_path):
    chat = open_chat('see:1')
    add_persona(chat)
    chat.page.locator('.persona-btn').click()
    chat.page.locator('.persona-control .dropdown-item', has_text='Pirate').click()
    pick(chat, picture())
    attach_file(chat, 'The harbour is closed.')
    chat.ask_and_wait('What is it?')
    chat.page.wait_for_timeout(300)
    path = save(chat, tmp_path)

    other = open_chat('see:1')
    open_dialog(other)
    assert other.page.get_by_role('button', name='Save a backup').is_disabled(), 'nothing to save'
    choose(other, path)
    other.page.get_by_text('1 chat, 1 image, 1 attached file, and 1 persona').wait_for()
    assert other.saved() == [], 'choosing a file must not change anything'
    other.close_dialog()

    assert restore(other, path) == 'Added 1 chat, 1 image, and 1 persona.'
    assert other.saved() == chat.saved()
    other.open_saved()
    other.page.locator(SHOWN).wait_for()
    assert other.page.locator('.persona-name').inner_text() == 'Pirate'
    assert 'notes.txt' in other.page.locator('#docStatus').inner_text()

    other.ask_and_wait('Are you sure?')
    messages = last_chat()['messages']
    assert 'pirate' in messages[0]['content'] and 'harbour' in messages[0]['content']
    assert messages[1]['images']

    # Again, which adds nothing.
    assert restore(other, path) == 'Everything in this backup was already here.'
    assert len(other.saved()[0]['tree']['nodes']) == 4


def test_a_backup_adds_what_is_missing_and_replaces_nothing(open_chat, tmp_path):
    chat = open_chat('ok:1')
    chat.ask_and_wait('first question')
    chat.ask_and_wait('second question')
    chat.page.wait_for_timeout(400)
    path = save(chat, tmp_path)

    chat.page.get_by_role('button', name='Delete this exchange').last.click()
    chat.page.locator('#confirmModal .btn-danger').click()
    chat.page.wait_for_timeout(300)
    chat.ask_and_wait('another question')
    chat.page.locator('.new-chat-btn').click()
    chat.ask_and_wait('new chat')
    chat.page.wait_for_timeout(300)
    chat.page.locator('.sidebar-toggle-btn').click()
    chat.page.locator('.conversation-main').nth(1).click()
    chat.page.locator('.user-message', has_text='another question').wait_for()

    assert restore(chat, path) == '1 chat got back missing messages.'
    assert len(chat.saved()) == 2
    # The open chat stays where it was, with the other version a click away.
    assert chat.page.locator('.user-message').last.inner_text() == 'another question'
    chat.page.locator('.user-action-row').get_by_role('button', name='version').first.click()
    chat.page.locator('.user-message', has_text='second question').wait_for()

    # The chat on screen can go on.
    chat.ask_and_wait('third question')
    assert sum(len(saved['tree']['nodes']) for saved in chat.saved()) == 10


def test_a_file_that_is_no_whole_backup_changes_nothing(open_chat, tmp_path):
    chat = open_chat()
    fake_openai(chat)
    chat.ask_and_wait('hello there')
    chat.page.wait_for_timeout(300)
    path = save(chat, tmp_path)
    before = chat.saved()

    lines = gzip.decompress(path.read_bytes()).splitlines(keepends=True)
    cut = tmp_path / 'cut.jsonl.gz'
    cut.write_bytes(gzip.compress(b''.join(lines[:-1])))
    other = tmp_path / 'other.jsonl'
    other.write_text(json.dumps({'hello': 'there'}))

    open_dialog(chat)
    for file, message in ((cut, 'damaged or incomplete'), (other, 'not a backup of this app')):
        choose(chat, file)
        chat.page.locator('#backupModal [role=alert]', has_text=message).wait_for()
        assert chat.page.get_by_role('button', name='Restore', exact=True).count() == 0
    assert chat.saved() == before
