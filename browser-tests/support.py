"""What the tests share: the page, and what reached the fake services."""

import json
import urllib.request

FAKE_PORT, BACKEND_PORT, APP_PORT = 11499, 3999, 5199
FAKE_URL = f'http://127.0.0.1:{FAKE_PORT}'
BACKEND_URL = f'http://127.0.0.1:{BACKEND_PORT}'
APP_URL = f'http://127.0.0.1:{APP_PORT}/'

EMBEDDING_MODEL = 'embeddinggemma-2:270m'
OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small'

# Enough context for web results.
ROOMY = {'contextWindow': 65536, 'defaultMax': 2048, 'setContext': False}

# Too little for them.
CRAMPED = {'contextWindow': 4096, 'defaultMax': 1024, 'setContext': False}

# Set when the services start.
fake_log = None

READ_STORE = """
async (store) => {
    const request = (r) => new Promise((resolve) => { r.onsuccess = () => resolve(r.result) })
    const db = await request(indexedDB.open('PLBChatDB'))
    const rows = await request(db.transaction(store).objectStore(store).getAll())
    return rows.map((row) => ({ ...row, blob: undefined }))
}
"""

# Collects every text an element shows from now on, frame by frame.
WATCH_STATUS = """
() => {
    window.statuses = new Set()
    const look = () => {
        statuses.add(document.querySelector('#statusText').textContent.trim())
        requestAnimationFrame(look)
    }
    look()
}
"""


class Chat:
    def __init__(self, browser, model=None, budget=None, provider='local'):
        self.provider = provider
        self.context = browser.new_context(viewport={'width': 1300, 'height': 900})
        self.context.set_default_timeout(10000)
        self.problems = []

        # Nothing outside this machine, such as the CDN the app loads Prism from.
        self.context.route(lambda url: not url.startswith(APP_URL), lambda route: route.abort())

        if model:
            self.use_model(model, first_visit_only=True)
        if budget:
            self._store_on_load(f'chatApp.ollamaBudget:{provider}:{model}', budget)

        self.page = self.context.new_page()
        self.page.on('pageerror', lambda error: self.problems.append(str(error)))
        self.page.on('console', self._note_vue_warning)

    def _note_vue_warning(self, message):
        if 'Vue warn' in message.text:
            self.problems.append(message.text)

    def _store_on_load(self, key, value):
        key, value = json.dumps(key), json.dumps(json.dumps(value))
        self.context.add_init_script(f'localStorage[{key}] ??= {value}')

    def use_model(self, model, first_visit_only=False):
        """Takes effect when the page is next loaded."""
        selection = {'provider': self.provider, 'key': model}
        if first_visit_only:
            self._store_on_load('chatApp.providerModel', selection)
        else:
            self.page.evaluate(
                "(value) => { localStorage['chatApp.providerModel'] = JSON.stringify(value) }",
                selection,
            )

    def load(self):
        self.page.goto(APP_URL)
        self.page.wait_for_selector('.model-control-btn')
        self.page.wait_for_timeout(200)

    def ask(self, text):
        self.page.fill('#promptInput', text)
        self.page.press('#promptInput', 'Enter')

    def wait(self):
        """Until the answer is finished."""
        self.page.wait_for_function(
            "!document.querySelector('.message-bubble.streaming, .typing-dots')"
        )
        self.page.wait_for_timeout(250)

    def ask_and_wait(self, text):
        self.ask(text)
        self.wait()

    def answers(self):
        texts = self.page.locator('.bot-message .message-content').all_inner_texts()
        return [text.strip() for text in texts]

    def open_saved(self):
        """Opens the most recent chat from the sidebar."""
        if not self.page.locator('.sidebar-list').is_visible():
            self.page.locator('.sidebar-toggle-btn').click()
            self.page.wait_for_timeout(350)
        self.page.locator('.conversation-main').first.click()
        self.page.wait_for_timeout(400)

    def saved(self, store='conversations'):
        return self.page.evaluate(READ_STORE, store)

    def open_model_menu(self):
        self.page.locator('.model-control-btn').click()
        self.page.wait_for_timeout(300)

    def open_connections(self):
        self.page.locator('[aria-label=Connections]').click()
        self.page.wait_for_timeout(400)

    def switch_on(self, mode):
        """Image mode or web search, from the + menu."""
        self.page.locator('.action-control-btn').click()
        self.page.locator('.dropdown-item', has_text=mode).click()
        self.page.locator('.pill').first.wait_for()

    def close_dialog(self):
        self.page.keyboard.press('Escape')
        self.page.wait_for_timeout(200)

    def status_history(self):
        return self.page.evaluate('() => [...window.statuses]')


# --- Stand-ins for single endpoints ---


def sse(*events):
    return ''.join(f'data: {json.dumps(event)}\n\n' for event in events)


SOME_TEXT = {'type': 'response.output_text.delta', 'delta': 'Some text'}


def openai_answer(text):
    response = {
        'id': 'r',
        'model': 'gpt',
        'output': [],
        'usage': {'input_tokens': 50, 'output_tokens': 5},
    }
    return sse(
        {'type': 'response.output_text.delta', 'delta': text},
        {'type': 'response.completed', 'response': response},
    )


def fake_openai(chat, body=None):
    """Answers every chat request with `body`. Returns the requests as they come in."""
    body = body or openai_answer('Hello')
    requests = []

    def answer(route):
        requests.append(route.request.post_data_json)
        route.fulfill(body=body, content_type='text/event-stream')

    chat.page.route('**/api/chat', answer)
    chat.page.route('**/api/title', lambda route: route.fulfill(json={'title': 'A title'}))
    return requests


# A stand-in for the network cannot send an answer bit by bit, so the page does it.
WRITE_SLOWLY = """
([lines, pause]) => {
    const fetchForReal = window.fetch
    window.fetch = (url, options) => {
        if (!String(url).endsWith('/api/chat')) return fetchForReal(url, options)

        const encoder = new TextEncoder()
        const body = new ReadableStream({
            async start(stream) {
                const send = (event) =>
                    stream.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\\n\\n`))
                for (let i = 0; i < lines; i += 1) {
                    send({ type: 'response.output_text.delta', delta: `Line ${i}\\n\\n` })
                    await new Promise((resolve) => setTimeout(resolve, pause))
                }
                send({ type: 'response.completed', response: { id: 'r', output: [] } })
                stream.close()
            },
        })
        return Promise.resolve(new Response(body))
    }
}
"""


def answer_slowly(chat, lines, pause):
    """Answers every question on this page with so many lines, and a pause in ms after each."""
    chat.page.route('**/api/title', lambda route: route.fulfill(json={'title': 'A title'}))
    chat.page.evaluate(WRITE_SLOWLY, [lines, pause])


def fake_embeddings(chat, vector_for=None, fail=False):
    """Returns the batches of text sent for embedding. Replaces an earlier fake."""
    batches = []
    vector_for = vector_for or (lambda text: [1, 0.2] if 'lpha' in text else [1, 0.9])

    def answer(route):
        texts = route.request.post_data_json['input']
        batches.append(texts)
        if fail:
            route.fulfill(status=500, json={'error': 'Cannot reach Ollama on this machine'})
        else:
            vectors = [vector_for(text) for text in texts]
            uses_openai = route.request.post_data_json['provider'] == 'openai'
            model = OPENAI_EMBEDDING_MODEL if uses_openai else EMBEDDING_MODEL
            route.fulfill(json={'model': model, 'embeddings': vectors})

    chat.page.unroute('**/api/embeddings')
    chat.page.route('**/api/embeddings', answer)
    return batches


RATES = 'Alpha rate is five. ' + 'word ' * 700 + '\n\nBeta rate is six. ' + 'other ' * 700


def add_document(chat, text=RATES, name='rates.txt', mime_type='text/plain'):
    content = text if isinstance(text, bytes) else text.encode()
    chat.page.locator('input[type=file][multiple]:not([accept^=image])').set_input_files(
        {'name': name, 'mimeType': mime_type, 'buffer': content}
    )
    chat.page.locator('#docStatus', has_text='1/1 embedded').wait_for()


def attach_file(chat, text, name='notes.txt'):
    """As context, which is sent along with every question."""
    chat.page.locator('input[type=file]:not([multiple])').set_input_files(
        {'name': name, 'mimeType': 'text/plain', 'buffer': text.encode()}
    )
    chat.page.locator('#docStatus', has_text=name).wait_for()


# --- The fake services ---


def unload_models():
    urllib.request.urlopen(f'{FAKE_URL}/unload').close()


def set_strata_state(state):
    body = json.dumps({'state': state}).encode()
    urllib.request.urlopen(f'{FAKE_URL}/strata-state', data=body).close()


def received(kind):
    prefix = f'{kind} '
    lines = fake_log.read_text().splitlines()
    return [json.loads(line.removeprefix(prefix)) for line in lines if line.startswith(prefix)]


def last_chat():
    return received('CHAT')[-1]
