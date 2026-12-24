"""Embedding files and searching them."""

import json
import re

from support import (
    APP_URL,
    RATES,
    ROOMY,
    add_document,
    attach_file,
    fake_embeddings,
    fake_openai,
    last_chat,
    received,
)


def make_pdf(pages, font):
    """A PDF with one line of text, given as a PDF string, on each page."""
    kids = ' '.join(f'{4 + 2 * i} 0 R' for i in range(len(pages)))
    objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        f'<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>',
        font,
    ]
    for i, text in enumerate(pages):
        drawing = f'BT /F1 24 Tf 72 700 Td {text} Tj ET'
        objects += [
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] '
            f'/Resources << /Font << /F1 3 0 R >> >> /Contents {5 + 2 * i} 0 R >>',
            f'<< /Length {len(drawing)} >>\nstream\n{drawing}\nendstream',
        ]

    pdf, offsets = '%PDF-1.4\n', []
    for number, content in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f'{number} 0 obj\n{content}\nendobj\n'
    size = len(objects) + 1
    table = ''.join(f'{offset:010} 00000 n \n' for offset in offsets)
    trailer = f'trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{len(pdf)}\n%%EOF\n'
    return f'{pdf}xref\n0 {size}\n0000000000 65535 f \n{table}{trailer}'.encode()


HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'

# Names its characters by their Shift JIS codes, and does not embed the font.
JAPANESE = (
    '<< /Type /Font /Subtype /Type0 /BaseFont /Ryumin-Light /Encoding /90ms-RKSJ-H '
    '/DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Ryumin-Light '
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> '
    '/FontDescriptor << /Type /FontDescriptor /FontName /Ryumin-Light /Flags 4 '
    '/FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 '
    '/CapHeight 700 /StemV 80 >> >>] >>'
)


# Nothing outside this machine can be reached here, so PDF.js has to come with the app.
def test_text_of_every_pdf_page_is_read(open_chat):
    chat = open_chat()
    embedded = fake_embeddings(chat)
    pdf = make_pdf(['(Alpha rate is five.)', '(Beta rate is six.)'], HELVETICA)
    add_document(chat, pdf, 'rates.pdf', 'application/pdf')
    text = ' '.join(passage for batch in embedded for passage in batch)
    assert 'Alpha rate is five.' in text and 'Beta rate is six.' in text
    chat.page.wait_for_timeout(200)
    assert not chat.page.workers, 'the worker of a finished document is still there'


def test_pdf_with_a_japanese_font_it_does_not_embed_is_read(open_chat):
    chat = open_chat()
    embedded = fake_embeddings(chat)
    codes = '東京の天気'.encode('shift_jis').hex()
    add_document(chat, make_pdf([f'<{codes}>'], JAPANESE), 'tenki.pdf', 'application/pdf')
    assert '東京の天気' in ' '.join(passage for batch in embedded for passage in batch)


def test_settings_can_be_saved_with_enter(open_chat):
    chat = open_chat()
    chat.page.locator('[aria-label="RAG Settings"]').click()
    chat.page.fill('#ragTopK', '9')
    chat.page.press('#ragTopK', 'Enter')
    chat.page.wait_for_timeout(200)
    saved = chat.page.evaluate("() => localStorage['chatApp.ragSettings']")
    assert json.loads(saved)['settings']['topK'] == 9


def test_model_searches_again_and_cites_each_passage_once(open_chat):
    chat = open_chat('tool:1')
    embedded = fake_embeddings(chat)
    add_document(chat)
    before = len(received('CHAT'))
    chat.ask_and_wait('what is the rate')

    answer = chat.answers()[-1]
    assert answer.startswith('Let me check.') and 'Final answer [1] after 1' in answer
    first, second = received('CHAT')[before:]
    assert 'rate is' in first['messages'][-1]['content']
    assert json.loads(second['messages'][-1]['content'])['found']
    assert embedded[-1] == ['beta 0']
    sources = chat.page.locator('.citation-chip').all_inner_texts()
    assert sources and len(set(sources)) == len(sources)


def test_vague_question_still_names_the_documents(open_chat):
    chat = open_chat('tool:1')
    fake_embeddings(chat)
    add_document(chat)
    # Nothing matches the question itself, only the model's own search.
    fake_embeddings(chat, lambda text: [1, 0.9] if 'beta' in text else [-1, 0])
    before = len(received('CHAT'))
    chat.ask_and_wait('tell me about this file')
    assert 'rates.txt' in received('CHAT')[before]['messages'][-1]['content']
    assert 'Final answer' in chat.answers()[-1]
    assert chat.page.locator('.citation-chip').count() > 0


def test_model_that_keeps_searching_has_to_answer(open_chat):
    chat = open_chat('loop:1', ROOMY)
    fake_embeddings(chat)
    add_document(chat)
    chat.ask_and_wait('what is the rate')
    assert 'Final answer [1] after 10' in chat.answers()[-1]


def test_answer_that_ends_in_another_search_says_so(open_chat):
    chat = open_chat('loop:1', ROOMY)
    fake_embeddings(chat)
    add_document(chat)
    chat.ask_and_wait('never finish')
    assert chat.page.get_by_text('the answer may be incomplete').count() == 1
    chat.load()
    chat.open_saved()
    assert chat.page.get_by_text('the answer may be incomplete').count() == 1


def test_room_the_model_uses_for_thinking_is_counted(open_chat):
    budget = {'contextWindow': 8192, 'defaultMax': 1024, 'setContext': False}
    chat = open_chat('loop:1', budget)
    fake_embeddings(chat)
    add_document(chat)
    chat.ask_and_wait('think hard about the rate')
    assert 'Final answer [1] after' in chat.answers()[-1]
    parts = [m['content'] + m.get('thinking', '') for m in last_chat()['messages']]
    words = len(' '.join(parts).split())
    assert words * 1.3 + budget['defaultMax'] < budget['contextWindow']


def test_model_without_tools_still_gets_the_passages(open_chat):
    chat = open_chat('plain:1')
    fake_embeddings(chat)
    add_document(chat)
    chat.ask_and_wait('what is the rate')
    assert 'complete' in chat.answers()[-1]
    assert 'tools' not in last_chat()
    assert 'rate is' in last_chat()['messages'][-1]['content']


def test_failed_search_is_reported_and_still_answered(open_chat):
    chat = open_chat('tool:1')
    fake_embeddings(chat)
    add_document(chat)
    fake_embeddings(chat, fail=True)
    chat.ask('what is the rate')
    chat.page.locator('.toast', has_text='Answering without your documents').wait_for()
    chat.wait()
    assert 'tools' not in last_chat()
    assert 'Final answer' in chat.answers()[-1]


def test_tiny_context_is_not_filled_with_passages(open_chat):
    budget = {'contextWindow': 2048, 'defaultMax': 512, 'setContext': False}
    chat = open_chat('tool:1', budget)
    embedded = fake_embeddings(chat)
    add_document(chat)
    before = len(embedded)
    chat.ask('what is the rate')
    chat.page.locator('.toast', has_text='no room left').wait_for()
    chat.wait()
    assert len(embedded) == before
    assert 'tools' not in last_chat()


def hold_embeddings(chat, answer_first=0):
    """Leaves embedding requests unanswered, after the first few. Returns them."""
    held, seen = [], []

    def answer(route):
        seen.append(route)
        if len(seen) <= answer_first:
            finish_embedding(route)
        else:
            held.append(route)

    chat.page.unroute('**/api/embeddings')
    chat.page.route('**/api/embeddings', answer)
    return held


def finish_embedding(route):
    vectors = [[1, 0.2] for _ in route.request.post_data_json['input']]
    route.fulfill(json={'model': 'embeddinggemma-2:270m', 'embeddings': vectors})


def stop(chat):
    chat.page.locator('#sendBtn', has_text='Stop').click()
    chat.page.locator('#statusText', has_text='Stopped').wait_for(timeout=2000)


def test_stop_works_while_the_question_is_looked_up(open_chat):
    chat = open_chat('ok:1')
    fake_embeddings(chat)
    add_document(chat)
    held = hold_embeddings(chat)
    before = len(received('CHAT'))
    chat.ask('what is the rate')
    chat.page.wait_for_timeout(300)
    assert len(held) == 1
    stop(chat)
    assert len(received('CHAT')) == before, 'asked the model after the stop'
    assert chat.page.locator('.toast', has_text='Answering without').count() == 0

    fake_embeddings(chat)
    chat.ask_and_wait('once more')
    assert 'complete' in chat.answers()[-1]


def test_stop_works_while_the_model_searches(open_chat):
    chat = open_chat('tool:1')
    fake_embeddings(chat)
    add_document(chat)
    held = hold_embeddings(chat, answer_first=1)
    before = len(received('CHAT'))
    chat.ask('what is the rate')
    chat.page.wait_for_timeout(900)
    assert len(held) == 1
    stop(chat)
    assert len(received('CHAT')) == before + 1


def test_file_cannot_be_removed_while_files_are_indexed(open_chat):
    chat = open_chat('ok:1')
    fake_embeddings(chat)
    add_document(chat)
    held = hold_embeddings(chat)
    chat.page.locator('input[type=file][multiple]:not([accept^=image])').set_input_files(
        {'name': 'rates.txt', 'mimeType': 'text/plain', 'buffer': RATES.encode()}
    )
    chat.page.locator('#statusText', has_text='Embedding rates.txt').wait_for()
    chat.page.locator('[aria-label="RAG Settings"]').click()
    remove = chat.page.get_by_label('Remove embeddings for rates.txt')
    assert remove.is_disabled()

    finish_embedding(held[0])
    chat.page.locator('.toast', has_text='Embedded').last.wait_for()
    remove.click()
    chat.page.locator('#confirmModal .btn-danger').click()
    chat.page.get_by_text('No embedded documents yet').wait_for()


def test_model_is_told_why_a_file_is_not_searched(open_chat):
    chat = open_chat('ok:1')
    fake_embeddings(chat)
    add_document(chat)
    results = chat.page.evaluate("""
        async () => {
            const { useRag } = await import('/src/composables/useRag.js')
            const rag = useRag()
            rag.sources.value = ['rates.txt', 'old.txt', 'off.txt']
            rag.enabledSources.value = ['rates.txt', 'old.txt']
            rag.outdatedSources.value = ['old.txt']
            const ask = (...sources) => rag.searchDocuments({ query: 'alpha', sources })
            return [await ask('old.txt'), await ask('off.txt'), await ask('rates.txt', 'old.txt'),
                await ask('typo.txt')]
        }
    """)
    old, off, both, typo = results
    assert 'press Re-index' in old['note'] and old['found'] == 0
    assert 'unticked' in off['note']
    assert both['found'] and 'press Re-index' in both['note']
    assert 'Retry with an exact name' in typo['note']
    assert all(r.get('available_sources', ['rates.txt']) == ['rates.txt'] for r in results)


# An index and settings as the app stored them when OpenAI made the embeddings.
CREATE_OLD_INDEX = """
async () => {
    const open = indexedDB.open('embeddingsDB', 2)
    open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('vectors', { keyPath: 'id' })
        store.createIndex('bySource', 'metadata.source')
    }
    await new Promise((resolve) => { open.onsuccess = resolve })

    const change = open.result.transaction('vectors', 'readwrite')
    for (let i = 0; i < 12; i++) {
        change.objectStore('vectors').put({
            id: `old.txt::${i}`,
            embedding: Array(1536).fill(0.1),
            text: `Alpha chunk ${i}`,
            tokens: 3,
            metadata: { source: 'old.txt', chunkIndex: i, totalChunks: 12 },
        })
    }
    await new Promise((resolve) => { change.oncomplete = resolve })
    open.result.close()

    localStorage['chatApp.ragSettings'] = JSON.stringify({
        version: 2,
        settings: {
            topK: 9, minSim: 0.33, chunkingTokens: 500,
            budgetTokens: 8000, overlapTokens: 64, minSnippetTokens: 250,
        },
    })
}
"""


def test_index_from_an_older_version_is_reindexed_on_request(open_chat):
    chat = open_chat('tool:1', load=False)
    chat.page.route(
        '**/blank', lambda route: route.fulfill(body='<html></html>', content_type='text/html')
    )
    chat.page.goto(f'{APP_URL}blank')
    chat.page.evaluate(CREATE_OLD_INDEX)
    chat.load()
    count = chat.page.locator('#docStatus')
    reindex = chat.page.get_by_role('button', name=re.compile('Re-index'))

    embedded = fake_embeddings(chat)
    assert '0/1 embedded' in count.inner_text()
    chat.ask_and_wait('hello there')
    assert not embedded and 'tools' not in last_chat(), 'searched an outdated index'
    chat.page.locator('[aria-label="RAG Settings"]').click()
    chat.page.get_by_text('needs re-indexing').wait_for()
    assert chat.page.locator('#ragTopK').input_value() == '9'
    assert chat.page.locator('#ragMinSim').input_value() == '0.6'
    chat.close_dialog()

    fake_embeddings(chat, fail=True)
    reindex.click()
    chat.page.locator('.toast', has_text='Re-indexing stopped').wait_for()
    assert reindex.count() == 1, 'cannot be tried again'

    embedded = fake_embeddings(chat)
    reindex.click()
    chat.page.get_by_text('1/1 embedded').wait_for()
    assert [text for batch in embedded for text in batch] == [f'Alpha chunk {i}' for i in range(12)]
    before = len(received('CHAT'))
    chat.ask_and_wait('what is the rate')
    assert 'Alpha chunk' in received('CHAT')[before]['messages'][-1]['content']

    chat.load()
    assert '1/1 embedded' in count.inner_text()
    assert reindex.count() == 0


DROP = """
(files) => {
    const transfer = new DataTransfer()
    for (const [name, type, text] of files) transfer.items.add(new File([text], name, { type }))
    const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
    document.querySelector('#chatContainer').dispatchEvent(event)
}
"""


def drop(chat, *names):
    """Drops documents that each say what they are called."""
    chat.page.evaluate(DROP, [[name, '', f'Alpha text of {name}'] for name in names])


def test_dropped_document_is_used_in_the_chat(open_chat):
    chat = open_chat('ok:1')
    batches = fake_embeddings(chat)
    use = chat.page.get_by_role('button', name='Use in this chat')
    status = chat.page.locator('#docStatus')

    drop(chat, 'first.md')
    chat.page.get_by_role('dialog', name='Add first.md').wait_for()
    chat.close_dialog()
    assert status.inner_text().strip() == '', 'added although it was cancelled'

    drop(chat, 'first.md')
    use.click()
    status.get_by_text('first.md').wait_for()
    chat.ask_and_wait('hello there')
    assert 'Alpha text of first.md' in str(last_chat()['messages'])

    drop(chat, 'second.md')
    assert 'It replaces first.md' in use.inner_text()
    use.click()
    status.get_by_text('second.md').wait_for()
    assert batches == [], 'embedded unasked'


def test_dropped_documents_are_indexed(open_chat):
    chat = open_chat('ok:1')
    batches = fake_embeddings(chat)
    drop(chat, 'first.md', 'second.py', 'film.mp4')
    chat.page.locator('.toast', has_text='Unsupported file type: film.mp4').wait_for()
    dialog = chat.page.get_by_role('dialog', name='Add 2 documents')
    assert dialog.locator('li').all_inner_texts() == ['first.md', 'second.py']
    assert 'embedded on this computer' in dialog.inner_text()
    assert dialog.get_by_role('button', name='Use in this chat').is_disabled()

    dialog.get_by_role('button', name='Index for searching').click()
    chat.page.locator('#docStatus', has_text='2/2 embedded').wait_for()
    assert [text for batch in batches for text in batch] == [
        'Alpha text of first.md',
        'Alpha text of second.py',
    ]


def test_dropped_file_that_cannot_be_read_opens_no_dialog(open_chat):
    chat = open_chat('ok:1')
    drop(chat, 'film.mp4')
    chat.page.locator('.toast', has_text='Unsupported file type: film.mp4').wait_for()
    assert chat.page.locator('#droppedFilesModal').count() == 0


def choose_embedder(chat, name):
    """Returns what the dialog says about it."""
    chat.page.locator('[aria-label="RAG Settings"]').click()
    provider = chat.page.get_by_label('Embedding Provider')
    provider.select_option(label=name)
    text = chat.page.locator('#ragSettingsModal').inner_text()
    similarity = chat.page.locator('#ragMinSim').input_value()
    chat.page.get_by_role('button', name='Apply').click()
    chat.page.wait_for_timeout(300)
    return text, similarity


def test_embedding_provider_is_chosen_apart_from_the_chat_model(open_chat):
    chat = open_chat('ok:1')
    asked = []
    chat.page.on(
        'request',
        lambda r: asked.append(r.post_data_json) if r.url.endswith('/api/embeddings') else None,
    )
    fake_embeddings(chat)
    add_document(chat)
    assert {request['provider'] for request in asked} == {'local'}
    status = chat.page.locator('#docStatus')
    reindex = chat.page.get_by_role('button', name=re.compile('Re-index'))

    # The same model on another machine: nothing to index again.
    text, similarity = choose_embedder(chat, 'Ollama · Remote')
    assert 'go to your remote Ollama' in text and 're-indexed' not in text
    assert similarity == '0.6'
    assert '1/1 embedded' in status.inner_text()

    text, similarity = choose_embedder(chat, 'OpenAI')
    assert 'go to OpenAI, which bills you' in text and 're-indexed' in text
    assert similarity == '0.33'
    chat.page.locator('.toast', has_text='1 file has to be re-indexed').wait_for()
    assert '0/1 embedded' in status.inner_text()

    # Nothing goes to OpenAI until it is asked for.
    asked.clear()
    chat.ask_and_wait('what is the rate')
    assert asked == []
    reindex.click()
    chat.page.get_by_text('1/1 embedded').wait_for()
    chat.ask_and_wait('what is the alpha rate')
    assert {request['provider'] for request in asked} == {'openai'}
    assert [request['kind'] for request in asked][-1] == 'query'
    assert 'Alpha rate' in str(last_chat()['messages'][-1])

    # Kept, whichever model answers.
    chat.load()
    assert '1/1 embedded' in status.inner_text()
    chat.page.locator('[aria-label="RAG Settings"]').click()
    assert chat.page.get_by_label('Embedding Provider').input_value() == 'openai'


def test_short_file_is_sent_whole(open_chat):
    chat = open_chat('ok:1')
    attach_file(chat, 'The harbour is closed.')
    assert chat.page.locator('#docStatus').inner_text().strip() == 'notes.txt'
    chat.ask_and_wait('hello there')
    system, question = last_chat()['messages']
    assert system['content'].endswith('The harbour is closed.')
    assert 'harbour' not in question['content']


def test_file_that_has_no_room_is_reported(open_chat):
    budget = {'contextWindow': 4096, 'defaultMax': 4000, 'setContext': False}
    chat = open_chat('ok:1', budget)
    attach_file(chat, 'The harbour is closed.')
    assert 'notes.txt (no room for it)' in chat.page.locator('#docStatus').inner_text()
    chat.ask_and_wait('hello there')
    assert chat.page.get_by_text('Answering without notes.txt').count() == 1
    assert 'harbour' not in json.dumps(last_chat()['messages'])


def test_openai_gets_the_same_length_of_a_file_whatever_the_model(open_chat):
    chat = open_chat()
    sent = fake_openai(chat)
    attach_file(chat, 'word ' * 100_000)
    assert 'notes.txt (first 40%)' in chat.page.locator('#docStatus').inner_text()
    chat.ask_and_wait('hello there')
    assert len(sent[0]['docContext']) == 200_000


def test_attached_file_belongs_to_its_chat(open_chat):
    chat = open_chat('ok:1')
    status = chat.page.locator('#docStatus')

    def sent():
        return 'harbour' in json.dumps(last_chat()['messages'])

    # Added before the chat exists.
    attach_file(chat, 'The harbour is closed.')
    chat.ask_and_wait('first chat')
    assert sent()

    chat.page.locator('.new-chat-btn').click()
    assert status.inner_text().strip() == ''
    chat.ask_and_wait('second chat')
    assert not sent()

    chat.load()
    assert status.inner_text().strip() == ''
    chat.page.locator('.sidebar-toggle-btn').click()
    chat.page.locator('.conversation-main').nth(1).click()
    status.get_by_text('notes.txt').wait_for()
    chat.ask_and_wait('still there?')
    assert sent()

    chat.page.locator('.action-control-btn').click()
    chat.page.get_by_text('Delete file context').click()
    chat.page.get_by_text('Document context cleared').first.wait_for()
    assert chat.saved('files') == []


def test_deleting_a_chat_deletes_its_file(open_chat):
    chat = open_chat('ok:1')
    chat.ask_and_wait('hello there')
    attach_file(chat, 'The harbour is closed.')
    chat.page.wait_for_timeout(200)
    assert [file['name'] for file in chat.saved('files')] == ['notes.txt']

    chat.page.locator('.sidebar-toggle-btn').click()
    chat.page.locator('.conversation-item').hover()
    chat.page.locator('.conversation-menu-btn').click()
    chat.page.locator('.conversation-item .dropdown-item-danger').click()
    chat.page.locator('#confirmModal .btn-danger').click()
    chat.page.locator('.conversation-empty').wait_for()
    assert chat.page.locator('#docStatus').inner_text().strip() == ''
    assert chat.saved('files') == []
