"""Finding a chat in the sidebar."""

import time

from support import last_chat

DAY = 24 * 3600 * 1000

STORE = """
async (chats) => {
    const open = indexedDB.open('PLBChatDB')
    await new Promise((resolve) => { open.onsuccess = resolve })
    const change = open.result.transaction('conversations', 'readwrite')
    for (const chat of chats) change.objectStore('conversations').put(chat)
    await new Promise((resolve) => { change.oncomplete = resolve })
}
"""

# Where a message is, from the top of the part of the chat that can be seen.
OFFSET = """
(message) => {
    const area = document.querySelector('#chatContainer').getBoundingClientRect()
    return message.getBoundingClientRect().top - area.top
}
"""


def saved_chat(number, title, days_ago, texts, branch=None):
    """A chat of questions and answers. `branch` is another answer to the first question."""
    when = int(time.time() * 1000) - days_ago * DAY
    nodes = []
    for i, text in enumerate(texts):
        nodes.append({
            'id': f'{number}-{i}',
            'parentId': f'{number}-{i - 1}' if i else None,
            'children': [f'{number}-{i + 1}'] if i + 1 < len(texts) else [],
            'activeChild': f'{number}-{i + 1}' if i + 1 < len(texts) else None,
            'role': 'assistant' if i % 2 else 'user',
            'content': text,
            'timestamp': when,
        })
    if branch:
        other = {**nodes[1], 'id': f'{number}-other', 'children': [], 'content': branch}
        nodes[0]['children'].append(other['id'])
        nodes.append(other | {'activeChild': None})
    return {
        'id': str(number),
        'title': title,
        'titleGenerated': True,
        'tree': {'version': 1, 'headId': f'{number}-{len(texts) - 1}', 'nodes': nodes},
        'createdAt': when,
        'updatedAt': when,
    }


LONG = 'A long answer. ' * 300


def with_chats(open_chat):
    chat = open_chat('ok:1')
    chat.page.evaluate(STORE, [
        saved_chat(1, 'Baking', 0, ['How much water?', LONG, 'And for rye?', 'Rye takes 80%.', 'Why?', LONG]),
        saved_chat(2, 'Trains', 1, ['When?', 'At noon.'], branch='At midnight, from platform 9.'),
        saved_chat(3, 'Boats', 60, ['Which harbour?', 'The old one.']),
    ])
    chat.load()
    return chat


def search(chat, text):
    chat.page.get_by_label('Search chats').fill(text)
    chat.page.wait_for_timeout(300)


def titles(chat):
    return chat.page.locator('.conversation-title').all_inner_texts()


def test_chats_are_grouped_by_date(open_chat):
    chat = with_chats(open_chat)
    chat.page.locator('.sidebar-toggle-btn').click()
    labels = chat.page.locator('.sidebar-list h2').all_inner_texts()
    assert labels[:2] == ['Today', 'Yesterday'] and len(labels) == 3
    assert titles(chat) == ['Baking', 'Trains', 'Boats']


def test_a_search_leads_to_the_message(open_chat):
    chat = with_chats(open_chat)
    chat.page.keyboard.press('Control+k')
    assert chat.page.evaluate('() => document.activeElement.ariaLabel') == 'Search chats'

    search(chat, 'RYE takes')
    assert titles(chat) == ['Baking']
    assert chat.page.locator('.excerpt mark').all_inner_texts() == ['Rye', 'takes']
    chat.page.get_by_text('1 chat found').wait_for()

    chat.page.locator('.conversation-main').click()
    message = chat.page.locator('.bot-message', has_text='Rye takes 80%.')
    message.wait_for()
    chat.page.wait_for_timeout(400)
    assert abs(message.evaluate(OFFSET)) < 40, 'the chat did not open at the message'
    assert chat.page.locator('.is-found').count() == 1
    chat.page.locator('.is-found').wait_for(state='detached')
    assert titles(chat) == ['Baking'], 'the results are still there for the next one'

    chat.page.get_by_label('Search chats').press('Escape')
    chat.page.wait_for_timeout(100)
    assert len(titles(chat)) == 3


def test_a_search_finds_another_branch_and_shows_it(open_chat):
    chat = with_chats(open_chat)
    chat.page.get_by_role('button', name='Search chats').click()
    box = chat.page.get_by_label('Search chats')
    box.fill('platform')
    box.press('Enter')
    chat.page.locator('.bot-message', has_text='from platform 9').wait_for()
    assert '2/2' in chat.page.locator('.bot-message .branch-nav').inner_text()

    # The chat goes on from there.
    chat.page.wait_for_timeout(300)
    chat.ask_and_wait('Which platform again?')
    assert 'platform 9' in str(last_chat()['messages'])


def test_a_search_without_results_says_so_and_a_new_chat_ends_it(open_chat):
    chat = with_chats(open_chat)
    chat.page.locator('.sidebar-toggle-btn').click()
    search(chat, 'zeppelin (')
    chat.page.get_by_text('No chat has these words.').wait_for()
    assert titles(chat) == []

    chat.page.locator('.new-chat-btn').click()
    chat.page.wait_for_timeout(200)
    assert len(titles(chat)) == 3


def test_only_the_latest_results_are_shown(open_chat):
    chat = open_chat('ok:1')
    chat.page.evaluate(STORE, [saved_chat(n, f'Chat {n}', n, ['Hello?', 'Hi.']) for n in range(60)])
    chat.load()
    chat.page.locator('.sidebar-toggle-btn').click()
    assert len(titles(chat)) == 60
    search(chat, 'hello')
    chat.page.get_by_text('60 chats found, the latest 50 shown').wait_for()
    assert len(titles(chat)) == 50 and titles(chat)[0] == 'Chat 0'


def test_the_shortcut_leaves_an_open_dialog_alone(open_chat):
    chat = open_chat('ok:1')
    chat.open_connections()
    chat.page.keyboard.press('Control+k')
    chat.page.wait_for_timeout(200)
    assert chat.page.evaluate("() => !!document.activeElement.closest('#connectionsModal')")
