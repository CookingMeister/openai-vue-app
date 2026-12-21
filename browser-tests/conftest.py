"""Starts the app against fake services, once for the whole run."""

import os
import socket
import subprocess
import time
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

import support
from support import APP_PORT, BACKEND_PORT, BACKEND_URL, FAKE_PORT, FAKE_URL, Chat

HERE = Path(__file__).parent
SERVERS = HERE / 'servers'
SCREENSHOTS = HERE / 'failures'

# Set even when empty, so that nothing is taken from server/.env.
BACKEND_ENV = {
    'HOST': '',
    'PORT': str(BACKEND_PORT),
    'OPENAI_API_KEY': '',
    'EXA_API_KEY': '',
    'OLLAMA_LOCAL_URL': FAKE_URL,
    'OLLAMA_REMOTE_URL': FAKE_URL,
    'OLLAMA_MAX_CONTEXT': '',
    'STRATA_REMOTE_URL': f'{FAKE_URL}/strata/v1',
    'STRATA_REMOTE_API_KEY': 'test-key',
}


def is_listening(port):
    with socket.socket() as s:
        return s.connect_ex(('127.0.0.1', port)) == 0


def wait_for(port, process, log):
    deadline = time.time() + 30
    while time.time() < deadline:
        if process.poll() is not None:
            break
        if is_listening(port):
            return
        time.sleep(0.1)
    pytest.exit(f'Nothing is listening on port {port}:\n{log.read_text()}', returncode=2)


@pytest.fixture(scope='session')
def services(tmp_path_factory):
    logs = tmp_path_factory.mktemp('logs')
    support.fake_log = logs / 'fake-services.log'
    processes = []

    commands = [
        (FAKE_PORT, ['fake-services.mjs'], {'FAKE_PORT': str(FAKE_PORT)}, 'fake-services'),
        (
            BACKEND_PORT,
            ['--import', (SERVERS / 'only-fakes.mjs').as_uri(), '../../server/index.js'],
            {**BACKEND_ENV, 'FAKE_URL': FAKE_URL},
            'backend',
        ),
        (
            APP_PORT,
            ['app.mjs'],
            {
                'APP_PORT': str(APP_PORT),
                'BACKEND_URL': BACKEND_URL,
                'CACHE_DIR': str(tmp_path_factory.mktemp('vite')),
            },
            'app',
        ),
    ]

    try:
        for port, arguments, env, name in commands:
            if is_listening(port):
                pytest.exit(f'Port {port} is in use, perhaps by another test run.', returncode=2)
            log = logs / f'{name}.log'
            with log.open('w') as output:
                process = subprocess.Popen(
                    ['node', *arguments],
                    cwd=SERVERS,
                    env={**os.environ, **env},
                    stdout=output,
                    stderr=subprocess.STDOUT,
                )
            processes.append(process)
            wait_for(port, process, log)
        yield
    finally:
        for process in processes:
            process.terminate()
        for process in processes:
            process.wait(timeout=10)


@pytest.fixture(scope='session')
def browser(services):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome')
        yield browser
        browser.close()


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(item, call):
    report = yield
    if report.when == 'call':
        item.failed = report.failed
    return report


@pytest.fixture
def open_chat(browser, request):
    """Opens the app in a fresh browser profile, with a local model if one is named.

    A test also fails if Vue warned about anything along the way.
    """
    chats = []

    def open_chat(model=None, budget=None, load=True, provider='local'):
        chat = Chat(browser, model, budget, provider)
        chats.append(chat)
        if load:
            chat.load()
        return chat

    yield open_chat

    if getattr(request.node, 'failed', False):
        SCREENSHOTS.mkdir(exist_ok=True)
        for i, chat in enumerate(chats):
            chat.page.screenshot(path=SCREENSHOTS / f'{request.node.name}-{i}.png')

    problems = [problem for chat in chats for problem in chat.problems]
    for chat in chats:
        chat.context.close()
    assert not problems
