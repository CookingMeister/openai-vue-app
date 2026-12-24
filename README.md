# Vue AI App

A self-hosted chat client for the OpenAI [Responses API](https://platform.openai.com/docs/api-reference/responses) and for models on your own [Ollama](https://ollama.com) or [Strata](https://github.com/RustingStudio/RustingStrata) server: streaming conversations, web search, image generation, and retrieval over your own documents, with the document index and chat history kept in your browser, and your API keys kept on your own server.

Vue 3 single-page app in front, small Express proxy behind. The browser never talks to OpenAI or a model server directly and never sees a key.

## Contents

- [Screenshot](#screenshot)
- [Features](#features)
  - [Chat](#chat)
  - [Personas](#personas)
  - [Branching](#branching)
  - [Documents and retrieval](#documents-and-retrieval)
  - [Images](#images)
  - [Conversations](#conversations)
- [Requirements](#requirements)
- [Setup](#setup)
  - [Who can call the API](#who-can-call-the-api)
  - [Ollama (optional)](#ollama-optional)
  - [Strata (optional)](#strata-optional)
  - [Images in questions](#images-in-questions)
  - [File context](#file-context)
  - [Document search](#document-search)
  - [Web search with local models](#web-search-with-local-models)
  - [Backup and restore](#backup-and-restore)
- [Scripts](#scripts)
- [Dependency maintenance](#dependency-maintenance)
- [Layout](#layout)
- [API](#api)
- [Configuration](#configuration)
- [Data and privacy](#data-and-privacy)
- [Notes and limits](#notes-and-limits)
- [Future development](#future-development)
- [License](#license)

## Screenshot

![Vue AI App chat interface](openai-vue-app/public/Screenshot_ai_app.png)

## Features

### Chat

- Streaming responses rendered incrementally as markdown, with syntax-highlighted code blocks (Prism grammars fetched on demand) and a copy button per block. Scroll up to read while the rest arrives; the arrow above the message box goes back to the end
- Model registry (GPT-5.1 through GPT-6.3 Astra) with per-model reasoning effort remembered across sessions
- Web search when you switch it on: OpenAI's own for OpenAI models, [Exa](https://exa.ai) for local models. Answers list the pages they cite as links
- Per-response stats: token counts, cached and reasoning tokens, time to first text, elapsed time, tokens/sec. Replies from Ollama and Strata add prompt reading and generation time as measured by the server, and Ollama's the model load; prompt speed appears when the server reports how much of the prompt came from its cache
- Images in a question: paste them, drop them on the app or pick them from the + menu, up to six at a time. Works with the OpenAI models, and with Ollama and Strata models that can see (see [Images in questions](#images-in-questions))
- A live estimate of how much of the context the next request takes up, broken down by history, draft, documents and RAG
- Regenerate, edit-and-resend, copy, and delete on any exchange

### Personas

- A persona is a set of instructions under a name, with optional sampling settings: temperature, top P, top K, min P and repeat penalty. Pick one next to the model. **Personas** in the sidebar is where to add, copy, change or delete them
- Two are built in: *Default*, for programming and general questions, and *C and PL/B*, for C89 in a classic style and Sunbelt PL/B. They cannot be changed in the app, but they can be duplicated
- The app puts a few rules of its own in front of every persona, so that answers display properly here: language tags on code blocks, a longer fence around Markdown source, no HTML except line breaks in tables, and no LaTeX. The editor shows them
- Each chat keeps its persona. A new chat starts with the one last picked. Changing a persona changes every chat that uses it, and a chat whose persona was deleted goes back to *Default*
- Sampling settings go to Ollama and Strata only, as OpenAI's reasoning models do not take them. An empty field keeps the model's default. In Strata, a sampling flag set on its command line or in its router file can win over the persona's
- Personas are saved in this browser and are not part of a chat's Markdown export

### Branching

- A conversation is a tree, not a list. Regenerating an answer or editing a prompt adds a version *beside* the old one instead of overwriting it, so nothing is discarded and neither action asks for confirmation
- Any message with alternatives gets a `‹ 2/3 ›` switcher. Moving between versions swaps the whole conversation below that fork, and each fork remembers the arm you last looked at, so stepping away and back lands where you left off
- The request context is rebuilt from the selected path alone: a turn taken on one branch never carries messages from a sibling arm
- The whole tree is saved, along with a head pointer per conversation, so reopening a chat restores the branch you were on with the others still one click away
- Deleting an exchange removes the prompt, every alternative answer to it, and everything below. The confirmation says how many messages that is. Deleting the last one removes the chat
- A conversation stored as a flat message list reads back as a single unbranched trunk and can be branched from there on

### Documents and retrieval

- Drop documents on the app, and it asks whether to use one in this chat or index them for searching. The + menu does the same
- Attach a file as plain context: `.txt`, `.md`, `.log`, `.htm(l)`, `.pdf`, `.docx`, and common source-code extensions. It belongs to its chat and is sent with every question there, cut to what the chosen model has room for (see [File context](#file-context))
- Or embed files into a browser-side vector store and let the model search them. You choose who makes the embeddings: Ollama on the machine running the server, a remote Ollama, or OpenAI (see [Document search](#document-search)). The index lives in IndexedDB and is never uploaded
- The model can call a `search_documents` tool mid-answer. The tool is *declared* on the server but *executed* in the browser, because that is where the index is: the call is streamed back, the client runs the search and returns the result on a follow-up request
- Answers cite the chunks they used, with source file and similarity score

### Images

- Generate with `gpt-image-2.6-sunburst` by switching the composer to image mode and describing what you want
- Size and quality are picked in Image Settings, from the sidebar: square, landscape, portrait, widescreen or tall, some of them also large, and low / medium / high / auto quality. The choice is saved per browser, and the server validates it against the same lists before forwarding
- Per-image stats: model, size, quality, token counts and time to complete
- Stop ends a request that is taking too long, for a new picture or an edit
- Images render at a readable size in the transcript; click one to open the full-resolution version in a new tab
- Edit any image you've generated: the button on it aims the composer at that image, and your next prompt becomes the edit instruction. The pill clears when you dismiss it or when the edit completes
- Edits go through `/v1/images/edits`, which re-renders the whole frame from your instruction rather than patching a region, so successive passes drift from the original. Captions and download names keep the original subject alongside each instruction
- Regenerate on a picture repeats the request that made it (a generation from the same prompt, an edit from the same instruction against the same source image), and the new attempt lands beside the old one as a branch. Rewriting the prompt of a picture does the same with the new words
- Images are stored as bytes in IndexedDB, in a separate object store so conversation records stay small

### Conversations

- Saved to IndexedDB as a message tree and listed in the sidebar; titles are generated automatically from the first exchange on the selected path
- Listed by when they were last used. The search above the list, or Ctrl+K, finds the chats that have all the words you type in their title or in one message, on any branch, and opens them at that message
- Export a chat as a Markdown file from its menu in the sidebar or the button at the top right: the branch on screen, with the model and the sources of each answer. Pictures are named, not included
- Backup and restore, from the sidebar: saves all chats with their images and attached files, and your personas, to one file, and adds such a file to what is in this browser or another one (see [Backup and restore](#backup-and-restore))
- Rename, delete, and switch between them without a round trip
- A question is saved when it is sent, and its answer every few seconds while it is written, so closing the page loses little. An answer that was cut short that way says so and can be regenerated
- The same chat can be open in several tabs. Each shows what the others add once an answer is finished, and questions asked at the same time become versions beside each other
- A failed turn is saved with its error and whatever text arrived. The error is shown and copied, but never sent to the model

## Requirements

- A supported, security-patched Node.js release. Tested with Node.js `26.15.1` and npm `11.21.3`; keep your development and deployment runtimes up to date rather than relying only on package engine minimums.
- An OpenAI API key for cloud features, or an Ollama or Strata server for text chat and titles.
- For document search: Ollama, best on the same machine, or an OpenAI API key.

## Setup

```bash
git clone <this repo>
cd openai-vue-app

npm ci                          # root: concurrently, for the combined dev script
npm ci --prefix server          # API dependencies
npm ci --prefix openai-vue-app  # app dependencies and test/build tools
```

The root, `server/` and `openai-vue-app/` each track their own `package-lock.json`. Use `npm ci` for fresh clones, CI, and deployment to reproduce the locked dependency trees; it requires the lockfile and manifest to agree.

Copy `server/.env.example`, name the copy `.env`, and add your own values:

```bash
cp server/.env.example server/.env
```

Only `OPENAI_API_KEY` needs a value. Delete that line if you only use your own Ollama or Strata server. The other settings are optional and explained in the file. Your `.env` is ignored by git, so your keys stay out of the repository.

Then start both processes:

```bash
npm start
```

The API listens on `http://localhost:3000` and the app on `http://localhost:5173`, which is the one to open. Vite proxies `/api` through to the server, so the browser only ever talks to one origin.

### Who can call the API

The API has no login, so it only listens on this machine and only answers this app. Requests from other websites, and requests addressed to a domain name rather than `localhost` or an IP address, get a 403. Command-line tools on the same machine still work.

To let other devices call it, set `HOST=0.0.0.0` in `server/.env` and restart. Anyone who can reach that port can then spend your OpenAI and Exa credit, so do this only on a network you trust.

### Ollama (optional)

The server defaults to `OLLAMA_LOCAL_URL=http://127.0.0.1:11434`. To enable a second profile, set `OLLAMA_REMOTE_URL` in `server/.env` to the trusted server's origin (for example `http://ollama.lan:11434`). Restart the backend after changes. Use Ollama's native API; a trailing `/v1` is also accepted. Leave `OPENAI_API_KEY` unset for Ollama-only use.

Open the model menu, choose a provider to list installed models, then click a model to activate it. Refresh re-reads the list. The selection is saved in this browser; startup does not probe Ollama. Until you click a model, the previous selection is still active. The first visit defaults to OpenAI.

**Connections** (plug icon or model menu) lets you switch profiles, type a model tag offline or explicitly test the connection to list models. Opening and saving this panel never probes Ollama. URLs are read-only in the browser: the backend accepts configured profiles, not arbitrary destinations. Ollama uses `/api/tags` for discovery and `/api/chat` for streaming text and titles.

Discovery also checks `/api/ps` for loaded models. Use **Inspect model** in Connections to read a single model's configured context, advertised maximum and thinking capability from `/api/show`. The result is remembered in this browser until you inspect the model again. Load state is a snapshot, shown with the time it was checked. It is read again after every reply, inspection, connection test and menu refresh, but never on startup or on a timer, so a model that Ollama has since unloaded still shows as loaded until the next check. If the context of a model is still unknown when a question needs it, for a search, a long file or a long chat, the app loads the model first and reads it then.

A loaded Ollama model has an **eject** button next to it in the model menu, which frees its memory at once instead of after Ollama's idle time. A model that is answering, here or for someone else, finishes first. It loads again with the next question.

For history planning the app prefers a custom budget, then the loaded runtime context, then an inspected `num_ctx`, then a 4,096-token fallback. The advertised maximum alone never determines the budget. Automatic planning reserves up to 1,024 tokens for output and leaves Ollama's settings alone. Custom budgets are saved in this browser per profile and model. Max output sets `num_predict` for chat. Context affects history planning only unless **Request this context size from Ollama** is checked. That option sends `num_ctx` for chat and titles and may reload the model or increase memory use. Uncheck **Custom token budget** and save to reset.

Ollama sends nothing until the first token exists, so loading a model, queueing behind another request and reading a long prompt all look like silence. The server waits up to 285 seconds for that first token, then treats 120 seconds without data as a stall. A whole reply may take 15 minutes.

**Thinking** is set per model in the model menu and saved in this browser. *Default* sends nothing, so the model decides. Click **Check options** once to read what a model accepts: recent Ollama versions list its levels, older ones get plain on and off. This reads metadata only and does not load the model. *Off* leaves the whole output limit for the answer, though a model that cannot stop thinking uses its lowest level instead. Titles always ask for no thinking.

Max output covers both thinking and answer tokens. Retrying without thinking keeps the same limit. If a reply stops early, use **Adjust token budget**, raise **Max output**, save and regenerate. Planning for an already loaded context does not require changing the server allocation limit.

The backend caps explicit `num_ctx` requests at 32,768 tokens by default. Set `OLLAMA_MAX_CONTEXT` in `server/.env` (4,096–1,048,576) and restart to change that ceiling. This does not increase the model's actual capacity or remove the app's history cap. Image generation is OpenAI-only. Plain text file context works with any provider.

### Strata (optional)

[Strata](https://github.com/RustingStudio/RustingStrata) is used through its OpenAI-compatible API (`/v1/chat/completions`). Add its address and key to `server/.env`, then restart the backend:

```ini
STRATA_REMOTE_URL=http://strata.lan:8080
STRATA_REMOTE_API_KEY=...
```

The key stays on the server: the browser never receives it, and it is never logged. Over plain `http` it crosses your network unencrypted, so keep the server on a network you trust.

Strata then appears as a provider in the model menu and in Connections, and works like Ollama with these differences:

- Context and thinking levels of the loaded model are read together with the model list, so there is nothing to inspect first. Those of another model are shown as unknown until it has been loaded once, by a question or with **Inspect model** → **Load model** in Connections, and are then remembered in this browser. The context is fixed when Strata starts and cannot be requested from here; a custom budget still limits the history and the output.
- Every model the server lists is offered. Asking one that is not loaded makes Strata switch to it, which takes a while and replaces the model for everyone using the server. Strata lists and switches models only for its admin key; with a customer key only the loaded one appears.
- Before each request the app checks that the server still has the chosen model and thinking level, because Strata silently uses something else if it does not. The levels of a model that is not loaded are unknown, so those are not checked.
- A title never makes Strata switch models. If another model has been loaded in the meantime, the chat keeps its provisional title until a later answer.
- The waiting times described for Ollama apply here too. A model that takes longer than 285 seconds to load can make the question fail; ask again once it is loaded.
- Thinking tokens are part of the output count; Strata does not report them separately.

### Images in questions

Each image is drawn anew in the browser before it is stored or sent: at most 2048 pixels on its long side and about 900 KB, as PNG or, if that is too large, as JPEG. What a camera writes into a file, such as the place a photo was taken, is left out.

An image goes along with every later question of its chat, like the text does, so it keeps taking up context and is billed each time. The context estimate counts it the way OpenAI does for most of its models; local models can differ. The newest images are sent first, up to 30 MB in a request to OpenAI and 5.4 MB to a local server, and the model is told how many are left out.

Ollama says whether a model can see images, and a question with one is refused if it cannot. Strata has to be started with a projector (`--mmproj`), and says so only when it gets an image. Images from earlier in the chat do not stop a question without any: a model that cannot see is told that there were some. Strata accepts requests of 8 MB unless it is started with a higher `--max-body`.

### File context

**Add file as context** keeps the text of the whole file in the browser with the chat it was added to, one file per chat, and cuts it each time a question is sent, so changing the model changes how much goes along. The line under the message box shows the share, such as `report.pdf (first 62%)`.

- **Ollama and Strata:** up to 70% of the context, or 75% of what the reply, the system prompt and a safety margin leave over, whichever is less. With a 262,144-token context that is about 740,000 characters of English prose, and less for code and tables.
- **OpenAI:** the first 200,000 characters, whatever the model, because the file is billed with every question.

The share is planned with an estimate. Code, tables and other dense text can take up to about a third more tokens than planned.

For a local model the file is part of the system message, so the server can reuse what it has read of it. The first question about a large file can take minutes; later ones mostly read only what is new, unless something else used the server in between. While more than about 50,000 tokens of a file are attached, the chat is named after the file and the first question instead of getting a title, because asking for one could make Strata drop the file and read it again. A title is made once the file is removed. To search a file that does not fit, use **Add files for embeddings**.

### Document search

Documents and the questions asked about them are embedded by the provider chosen in RAG Settings, whichever one answers the chat. The choice does not follow the chat model, as vectors from different models cannot be compared.

| Provider | Model | What leaves this machine |
| --- | --- | --- |
| Ollama · Local (default) | `embeddinggemma-2:270m` | Nothing |
| Ollama · Remote | the same | The text of the files and your questions go to the server at `OLLAMA_REMOTE_URL` |
| OpenAI | `text-embedding-3-small` | The text of the files and your questions go to OpenAI, which bills you for it, even when a local model answers |

Choose **Ollama · Remote** only if that server can keep two models loaded. If it is limited to one (`OLLAMA_MAX_LOADED_MODELS=1`), every question that searches documents unloads the chat model to embed the question, then loads it again to answer. The embedding model counts even though it runs on the CPU, and a long `keep_alive` does not protect the chat model. With such a server, let **Ollama · Local** or OpenAI make the embeddings: the chat model then stays loaded.

If the chosen provider cannot be reached, questions are answered without the documents. No other one is tried in its place.

For Ollama, pull the model once; it is about 300 MB:

```bash
ollama pull embeddinggemma-2:270m
```

With Ollama it runs on the CPU, so it takes no GPU memory from the chat model. A question takes well under a second once the model is loaded; indexing is slower, at roughly a second per 500-token chunk on an older 4-core desktop.

The model is told the names of the files ticked in RAG Settings, so it can search for "this file" without asking which one. Those names and the passages that match go to the provider you are chatting with. A model that cannot call tools still gets the passages that match your question; it just cannot search again in its own words. With Ollama and Strata, results are limited to what fits in the model's context, counting the model's own thinking between searches, so a 4,096-token context leaves room for only a few passages.

Files indexed with another embedding model are not searched until you click **Re-index** at the bottom of the page. That is also when their text goes to a provider you have just chosen. The stored text is used, so the original files are not needed. Each model scores on a scale of its own, so choosing one sets **Min Similarity** to what suits it.

### Web search with local models

Ollama and Strata have no web search of their own, so the app uses [Exa](https://exa.ai). It needs no account or key: by default it goes through the free endpoint Exa runs for AI agents. That endpoint has a limit, which Exa does not publish, and Exa may change it. If you run into it, create a key and add it to `server/.env`, then restart:

```ini
EXA_API_KEY=...
```

Pick **Web Search** from the **+** menu. It is off until you do, and switches off again when you change provider. The model is told to search before it answers, but the decision is its own; a line under each answer says whether it did. It can open a result with `read_web_page`. It must be a model that can use tools; otherwise you get an error rather than an answer that quietly skipped the search.

- **Limits.** One question can make at most 8 searches and page reads. With a key, the server logs the price of each request, but never what was searched for.
- **Context.** Results and pages are cut to what fits. With a 4,096-token context there is no room, and the app answers without searching and tells you so.
- **Safety.** Web pages can contain text meant to mislead a model. It can therefore only open pages that a search returned or that you linked yourself, never an address it made up, and never one on your own network. Pages are fetched by Exa, not by this server. Pictures in answers are shown as links, so that nothing loads by itself.

### Backup and restore

A backup is one compressed file. It is not encrypted, so anyone who has it can read the chats. It leaves out files added for embeddings, which have to be added again, and settings such as the model and its budgets. API keys are not in it, as they never reach the browser.

Restoring adds to what is there and replaces nothing, so it can be repeated, and backups of two browsers can be brought together:

- A chat that is not there is added. One that is there keeps its title and persona, and gets the messages it does not have as versions beside its own.
- Chats and messages that were deleted since the backup come back.
- A persona that is there stays as it is.
- An attached file comes back with its chat only, not to a chat that is there.

The whole file is checked before anything changes. If the browser runs out of room halfway, what was restored stays, and restoring again continues from there.

## Scripts

| Where | Command | Does |
| --- | --- | --- |
| root | `npm start` | Runs the server and the Vite dev server together |
| `server/` | `npm start` | API only, on `PORT` (default 3000) |
| `openai-vue-app/` | `npm run dev` | App only, on 5173 |
| `openai-vue-app/` | `npm test` | Runs the regression tests: document extraction, providers, Ollama and Strata, personas, document search, web search, stream handling and rendering, clipboard, saved conversations. No network or inference |
| root | `npm run test:browser` | Clicks through the whole app in Chrome, against a fake Ollama, Strata and Exa |
| `openai-vue-app/` | `npm run build` | Production bundle into `dist/` |
| `openai-vue-app/` | `npm run preview` | Serves the built bundle |

### Browser tests

`npm run test:browser` takes about two minutes and needs [uv](https://docs.astral.sh/uv/) and Google Chrome, as well as installed npm dependencies. uv fetches Python packages on the first run. Run some of them by name, with pytest's own options after `--`:

```bash
npm run test:browser -- -k web_search
```

They start their own backend, app and fake services on ports 3999, 5199 and 11499, so they can run beside a development server. Nothing is sent to a real AI service: keys and addresses in `server/.env` are not used, and the test backend refuses to contact anything but the fakes. When a test fails, a screenshot is saved in `browser-tests/failures/`. A test also fails if Vue reports a warning on the way.

## Dependency maintenance

When intentionally updating dependencies, use `npm install` or `npm update` in the relevant project, then commit its `package.json` and `package-lock.json` together. The browser tests' Python packages are in `browser-tests/pyproject.toml` and `uv.lock`; update them with `uv lock --upgrade --project browser-tests`. Do not edit lockfiles by hand.

From the repository root, verify changes with:

```bash
npm audit
npm audit --prefix server
npm audit --prefix openai-vue-app
npm test --prefix openai-vue-app
npm run build --prefix openai-vue-app
npm run test:browser
```

Also smoke-test the affected UI/API paths with a real model. `npm audit` checks npm dependencies, not the Node.js runtime or libraries loaded separately from a CDN; those need separate security reviews.

## Layout

```text
openai-vue-app/          Vue 3 + Vite front end
  src/
    App.vue              Chat shell: message list, composer, sidebar, header
    main.js              Entry: vendor CSS, Bootstrap runtime, mount
    assets/main.css      Theme tokens, base styles, scrollbars
    components/          Dialogs, connection and persona settings, provider icon, pop-up panel, streaming border
    composables/         Chat stream, message tree, conversations, models, personas, image settings, RAG, web search, tokens, toasts, confirm
    directives/          v-bs-tooltip
    utils/               IndexedDB, message tree shape, markdown, Prism, documents, images, clipboard

server/                  Express proxy (MVC)
  routes/                Endpoint definitions
  controllers/           Request/response handling
  services/              OpenAI, Ollama, Strata and Exa calls, streaming
  middleware/            Refuses requests from other websites
  config/                Model registry, system prompt, persona limits, context instructions
  utils/                 History sanitizing, token counting, public address check

browser-tests/           End-to-end tests (Python, pytest, Playwright)
  servers/               Fake Ollama, Strata and Exa, and the app on its own ports
```

The front end resolves `@` to `src/`, configured in `vite.config.js` and mirrored in `jsconfig.json` for the editor.

## API

The browser reaches every service through these routes. An OpenAI model that is not in the registry is replaced by the default one. Ollama and Strata models are whatever those servers offer, and the browser can only choose a configured server, never an address.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/chat` | Streams a response (SSE passthrough), including tool calls |
| `GET` | `/api/models` | The model registry and defaults, revalidated on every load |
| `GET` | `/api/models/:provider` | Lists the models of an Ollama or Strata server |
| `GET` | `/api/models/:provider/running` | Which models that server has loaded |
| `POST` | `/api/models/:provider/inspect` | Reads one model's context and thinking levels, without loading it |
| `POST` | `/api/models/:provider/load` | Loads a model, to learn the context it gets |
| `POST` | `/api/models/:provider/unload` | Ejects a model from an Ollama server, to free its memory |
| `POST` | `/api/title` | Generates a conversation title from the first exchange |
| `POST` | `/api/embeddings` | Batch-embeds text with the chosen provider (`kind`: `query` or `document`) |
| `POST` | `/api/web/search` | Searches the web with Exa, for local models |
| `POST` | `/api/web/page` | Returns the text of one public web page, through Exa |
| `POST` | `/api/image/generate-image` | Generates an image |
| `POST` | `/api/image/edit-image` | Edits one from a text instruction (multipart, in-memory, 25 MB cap) |

## Configuration

Most of what you'd want to change lives in `server/config/`:

- **`models.js`**: the registry. Each entry sets its output-token field, default cap, context window, and which reasoning efforts it accepts. `DEFAULT_MODEL_KEY` picks the startup model; `TITLE_MODEL` names the cheap model used for titles.
- **`systemPrompt.js`**: the rules sent with every persona, and the built-in personas.
- **`personas.js`**: the sampling settings a persona can have, with their limits.
- **`contextInstructions.js`**: how the model is told to treat attached documents, retrieved passages and web results.

RAG defaults (chunk size, overlap, top-k, similarity floor, token budget) are in `composables/useRag.js` and adjustable per session from the RAG settings dialog. Overrides persist in `localStorage`; bumping `RAG_PRESET_VERSION` discards stale ones.

## Data and privacy

Conversations, attached files, generated images and document embeddings all live in your browser's IndexedDB (`PLBChatDB` and `embeddingsDB`), and personas in its `localStorage`. There is no database on the server and no user accounts. The server holds the API keys, forwards requests, and stores nothing.

Chat history, with the images in it, attached text and title prompts go to the selected provider. Switching providers mid-conversation can therefore share earlier turns with the new provider. Requests to make or change an image go to OpenAI. With Web Search on, a local model's search terms and the addresses of the pages it opens go to Exa; the model writes those terms from your messages. Embedding happens on the machine running the server unless you choose a remote Ollama or OpenAI in RAG Settings, which then get the whole text of the files you index and every question asked while files can be searched. The passages that match a question, and the names of the files searched, go to the provider answering it. Clearing site data deletes the local history, and only a [backup](#backup-and-restore) can bring it back. The app asks the browser not to clear it by itself when disk space runs low, which the browser can refuse, and which is not possible over plain HTTP from another machine.

## Notes and limits

- **No authentication.** Anyone who reaches the server can spend your API credits, so keep it on localhost or put a proxy in front of it before exposing it.
- mammoth (for `.docx`) and Prism grammars load from a CDN on first use rather than being bundled, so the app needs network access for those features the first time. Both are pinned by version; the mammoth script is also checked against an SRI hash.
- PDFs are read with [PDF.js](https://mozilla.github.io/pdf.js/) from npm (`pdfjs-dist`), so `npm audit` covers it. The build puts it in files of its own, loaded with the first PDF, and its character maps in `dist/pdfjs-cmaps/`. Those are needed for Chinese, Japanese and Korean PDFs that do not embed their fonts. PDF.js supports current browsers only, and a web server for `dist/` has to send `.mjs` files as JavaScript. A scanned PDF without a text layer has no text to read.
- Document extraction regression tests use Node's test runner and jsdom. Run `npm test --prefix openai-vue-app`; they cover HTML titles, text boundaries, nested lists/tables, code formatting and content preservation through chunk preparation, without calling OpenAI. PDFs are covered by the browser tests, with the real PDF.js.
- Re-embed previously indexed HTML files to apply extraction improvements, and files with little whitespace, such as compact JSON or Chinese text, to have them split into chunks of the right size. Existing stored chunks are not rebuilt automatically.

## Future development

Planned, in rough order of priority. None of it is built yet.

### Next

1. **Basalt**: one more provider, next to Ollama and Strata.

### Everyday use

2. **Continue a cut-off answer**: pick up where a reply stopped at the output limit, instead of regenerating it.
3. **Folders**: to group chats.

### Working with models

4. **What was sent**: show the exact system prompt, history and settings behind an answer.
5. **Side-by-side answers**: put one question to two models and compare. Two models on the same local server may have to take turns.

### Display

6. **Copy table button**: like the one on code blocks.
7. **Mermaid diagrams**: draw diagrams that a model writes as text. Needs a library.
8. **LaTeX maths**: draw formulas, with KaTeX for instance. Needs a library, and the rule that tells models not to use LaTeX has to go.

## License

MIT © Shawn Meister. See [LICENSE](LICENSE).
