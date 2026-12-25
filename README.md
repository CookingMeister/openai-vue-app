# Vue AI App

A chat app you run yourself. It works with OpenAI models through the [Responses API](https://platform.openai.com/docs/api-reference/responses), and with models on your own [Ollama](https://ollama.com) or [Strata](https://github.com/RustingStudio/RustingStrata) server.

You can search the web, ask about images, create pictures and search your own documents. Your chats and your document index stay in your browser, and your API keys stay on your server.

The front end is a Vue 3 single-page app. Behind it sits a small Express server that passes requests on to OpenAI or your model server, so the browser never sees a key.

## Contents

- [Screenshot](#screenshot)
- [Features](#features)
  - [Chat](#chat)
  - [Personas](#personas)
  - [Branching](#branching)
  - [Documents](#documents)
  - [Images](#images)
  - [Saved chats](#saved-chats)
- [Requirements](#requirements)
- [Setup](#setup)
  - [Who can use the server](#who-can-use-the-server)
  - [Ollama (optional)](#ollama-optional)
  - [Strata (optional)](#strata-optional)
- [How things work](#how-things-work)
  - [Images in questions](#images-in-questions)
  - [Files used in a chat](#files-used-in-a-chat)
  - [Document search](#document-search)
  - [Web search with local models](#web-search-with-local-models)
  - [Backup and restore](#backup-and-restore)
- [Scripts](#scripts)
- [Updating dependencies](#updating-dependencies)
- [Layout](#layout)
- [API](#api)
- [Configuration](#configuration)
- [Data and privacy](#data-and-privacy)
- [Known limits](#known-limits)
- [Future development](#future-development)
- [License](#license)

## Screenshot

![A chat with an answer that has code in it, and the list of saved chats](openai-vue-app/public/Screenshot_ai_app.png)

## Features

### Chat

- Answers appear as they are written, with Markdown and highlighted code. Code blocks and tables have a copy button, and a copied table can be pasted into Word or a spreadsheet. You can scroll up and read while the rest arrives.
- OpenAI models from GPT-5.1 to GPT-6.3 Astra. The app remembers the reasoning effort you pick for each one.
- Web search when you switch it on. OpenAI models use OpenAI's search, and local models use [Exa](https://exa.ai). Answers link to the pages they cite.
- Up to six images with a question. Paste them, drop them on the app or pick them from the **+** menu. The model has to be able to see images, see [Images in questions](#images-in-questions).
- A meter showing how much of the model's context your next question will use. Click it for a breakdown.
- Stats for each answer: tokens, time to the first text, total time and tokens per second. Ollama and Strata also report how long they spent reading the prompt, and Ollama how long it took to load the model.
- Continue an answer that was cut off, by the output limit or because the connection dropped or the page was closed. The rest is added to the same answer, with the same reasoning or thinking setting.
- Copy, regenerate or delete any answer, and edit a question to ask it again.

### Personas

A persona is a set of instructions with a name. It can also have sampling settings: temperature, top P, top K, min P and repeat penalty. Pick one next to the model, and manage them under **Personas** in the sidebar.

- Two are built in. *Default* is for programming and general questions. *C and PL/B* is for C89 in a classic style and Sunbelt PL/B. You can't edit these, but you can duplicate them and edit the copy.
- Each chat keeps its persona, and a new chat starts with the one you picked last. If you edit a persona, every chat that uses it changes too. If you delete one, its chats go back to *Default*.
- Sampling settings only go to Ollama and Strata, because OpenAI's reasoning models don't accept them. Leave a field empty to keep the model's default. Strata's own command-line or router settings can override yours.
- The app adds a few rules of its own in front of every persona, so that answers display properly here. You can read them in the persona editor.

### Branching

- Regenerating an answer or editing a question adds a new version and keeps the old one. Use the `‹ 2/3 ›` arrows to switch between versions.
- Switching a version also switches everything that came after it. The app remembers where you were on each branch.
- The model only sees the branch you're looking at.
- Deleting an exchange removes the question, all of its answers and everything below them. The app tells you how many messages that is before it does so.

### Documents

- Drop a document on the app and it asks what you want to do with it. You can use it in the current chat or index it for searching. The **+** menu offers the same two choices.
- A file used in a chat goes along with every question there, see [Files used in a chat](#files-used-in-a-chat).
- An indexed file can be searched from any chat. The model gets the passages that match your question, and can search again in its own words if they don't answer it, see [Document search](#document-search).
- Answers name the file and the passage they used, with a score for how well it matched.
- The app reads `.txt`, `.md`, `.log`, `.html`, `.pdf` and `.docx` files, and most common source code files.

### Images

These features need an OpenAI key. They use the model `gpt-image-2.6-sunburst`.

- Choose **Create image** in the **+** menu and describe the picture. **Image Settings** in the sidebar has the size and quality.
- To change a picture, press the pencil on it and describe the change. OpenAI redraws the whole picture each time, so details can drift after a few edits.
- Regenerate makes another attempt and keeps the first one. Editing the prompt does the same with your new words.
- You can stop a request that is taking too long.
- Click a picture to open it at full size, or use the button on it to download it.
- Each picture has its own stats: model, size, quality, tokens and time.

### Saved chats

- Chats are saved in your browser and get a title automatically. The sidebar groups them by when you last used them.
- Search them from the sidebar or with Ctrl+K (Cmd+K on a Mac). It looks through titles and messages, and opens the chat at the message it found. All the words you type have to be in the title or in the same message.
- A question is saved the moment you send it, and the answer every few seconds while it arrives. If you close the page halfway through, you keep what was saved and can continue from there.
- You can have the same chat open in several tabs. Each one picks up what the others add.
- Export a chat as a Markdown file. It contains the branch on screen with its sources, and the names of any pictures.
- Back up everything to a file, and restore it here or in another browser, see [Backup and restore](#backup-and-restore).

## Requirements

- Node.js, in a version that still gets security updates. The app is tested with Node.js 26.
- An OpenAI API key, or an Ollama or Strata server. Creating pictures always needs OpenAI.
- For document search, either Ollama or an OpenAI API key.

## Setup

```bash
git clone https://github.com/CookingMeister/openai-vue-app.git
cd openai-vue-app

npm ci
npm ci --prefix server
npm ci --prefix openai-vue-app
```

The project has three `package.json` files: one at the root that starts everything, one for the server and one for the app. That's why there are three installs.

Next, copy the example settings and add your own values:

```bash
cp server/.env.example server/.env
```

Only `OPENAI_API_KEY` needs a value. Delete that line if you only use Ollama or Strata. Everything else is optional and explained in the file. Git ignores `.env`, so your keys won't end up in a commit.

Then start it:

```bash
npm start
```

Open `http://localhost:5173`. The server runs on port 3000, and the app passes its requests on to it.

### Who can use the server

The server has no login. It only listens on your own computer, and it refuses requests that come from other websites. Command-line tools on the same computer can still call it.

To use the app from another device, run `npm start` in `server/` and `npm run dev -- --host` in `openai-vue-app/`. Then open your computer's IP address on port 5173. If something needs to reach the server directly, set `HOST=0.0.0.0` in `server/.env` and restart it.

Either way, anyone who can reach the app can spend your OpenAI and Exa credit. Only do this on a network you trust.

### Ollama (optional)

The app looks for Ollama at `http://127.0.0.1:11434`. If yours uses another port, change `OLLAMA_LOCAL_URL` in `server/.env`. You can add a second server with `OLLAMA_REMOTE_URL`, for example `http://ollama.lan:11434`. Restart the server after changing either one.

To pick a model, open the model menu, choose a provider and click one of its models. The app doesn't contact Ollama when it starts, so use the refresh button if the list looks out of date.

**Loaded models.** The menu shows which models are loaded, as of the last time the app checked. It checks after each answer and whenever you refresh the list. The eject button next to a loaded model frees its memory right away. If the model is still answering, it finishes first.

**Context size.** The app needs to know how much context a model has so that it can fit your chat into it. It uses the first of these that it knows:

1. the budget you set for the model in **Connections**
2. the context Ollama reports for the loaded model
3. the `num_ctx` in the model's settings, once you've pressed **Inspect model** in Connections
4. 4,096 tokens

If it doesn't know the size and your question needs it, the app loads the model first and asks. The maximum a model advertises is shown but never used for this.

The app keeps a quarter of the context free for the answer, up to 16,384 tokens. It only plans with this number. Ollama gets no limit unless you set **Max output** in a custom budget.

A custom budget only tells the app how to plan. To make Ollama use that context size, tick **Request this context size from Ollama**. That can reload the model and use more memory. The server won't ask for more than 32,768 tokens unless you raise `OLLAMA_MAX_CONTEXT`, which can be anything from 4,096 to 1,048,576.

**Thinking.** You set this per model in the model menu. *Default* leaves it to the model. Press **Check options** once to see what the model accepts. Thinking counts towards the output limit, so if answers stop early, raise **Max output** in Connections or turn thinking off. Some models can't stop thinking completely and use their lowest level instead.

**Waiting.** Ollama sends nothing while it loads a model, waits behind another request or reads a long prompt. The server gives it 285 seconds to start answering. After that, a gap of 120 seconds counts as a failure, and a whole answer can take up to 15 minutes.

### Strata (optional)

Add the address and key of your [Strata](https://github.com/RustingStudio/RustingStrata) server to `server/.env`, then restart:

```ini
STRATA_REMOTE_URL=http://strata.lan:8080
STRATA_REMOTE_API_KEY=...
```

The key stays on the server and is never logged. Over plain `http` it crosses your network unencrypted, so only use it on a network you trust.

Strata then shows up as a provider in the model menu. It works like Ollama, with a few differences:

- Strata describes the loaded model by itself, so there's nothing to inspect. It says nothing about a model until that model has been loaded once.
- Strata sets the context size when it starts. You can't change it from here, but a custom budget still limits the chat history and the length of answers.
- If you ask a model that isn't loaded, Strata switches to it. That takes a while and replaces the model for everyone else using the server.
- Strata only lists and switches models for its admin key. With a customer key you see just the loaded one.
- The app checks that Strata still has your model and thinking level before each request, because Strata would otherwise use something else without telling you.
- If a model takes longer than 285 seconds to load, the question fails. Ask again once it's loaded.

## How things work

### Images in questions

The browser makes a smaller copy of each image before it stores or sends it. The copy is at most 2048 pixels on its long side and about 900 KB, saved as a PNG, or as a JPEG if that would be too large. This also removes hidden details such as the place a photo was taken.

An image goes along with every later question in that chat, just like the text does. It keeps using context, and OpenAI bills you for it each time. Start a new chat when you're done with it.

A request to OpenAI can carry up to 30 MB of images, and one to a local server 5.4 MB. If a long chat has more than that, the newest ones go first and the model is told how many are missing.

With Ollama, the app checks whether the model can see images and tells you if it can't. Strata has to be started with a projector file (`--mmproj`). It also refuses requests over 8 MB unless you start it with a higher `--max-body`.

### Files used in a chat

A chat can have one file. Its text is stored with the chat and sent with every question, cut to fit the model. The line under the message box shows how much is sent, for example `report.pdf (first 62%)`.

- OpenAI gets the first 200,000 characters, whichever model you use, because you pay for the file with every question.
- Ollama and Strata get up to 70% of the context. The app sends less if the answer and the chat need the room.

The app estimates how many tokens the text will take. Code and tables can take up to a third more than it expects.

The first question about a large file can take a local model several minutes. Later ones are much faster, because the server can reuse what it has already read. While a file of more than about 50,000 tokens is attached, the chat is named after the file. Asking the model for a title could make the server read the whole file again.

If a file doesn't fit, index it for searching.

### Document search

When you index a file, the app cuts its text into passages of about 500 tokens and turns each one into a list of numbers, called an embedding. It does the same with every question you ask, then finds the passages whose numbers are closest. Those go to the chat model along with your question.

You choose what makes the embeddings in **RAG Settings**, in the sidebar. This is separate from the model you chat with.

| Provider | Model | What leaves your computer |
| --- | --- | --- |
| Ollama · Local (default) | `embeddinggemma-2:270m` | Nothing |
| Ollama · Remote | `embeddinggemma-2:270m` | The files you index and your questions, to your own server |
| OpenAI | `text-embedding-3-small` | The files you index and your questions, to OpenAI, which bills you for it |

This table is only about the embeddings. The passages that match and the names of your files always go to the model you're chatting with.

The provider has to be running every time you ask something, not only when you add files. If the app can't reach it, it answers without your documents and tells you so. It never switches to another provider by itself.

For either kind of Ollama, download the model once. It's about 300 MB:

```bash
ollama pull embeddinggemma-2:270m
```

It runs on the processor and leaves your graphics memory alone. Indexing took about a second per passage on an older 4-core desktop.

**If your Ollama server only keeps one model loaded**, don't use it for both chatting and embeddings. Each question would unload the chat model to make the embedding, then load it again to answer. This happens even though the embedding model runs on the processor, and a long `keep_alive` doesn't prevent it. Let another computer's Ollama or OpenAI make the embeddings.

Embeddings from different models can't be compared. If you change to another model, press **Re-index** under the message box to make your files searchable again. You don't need the original files. RAG Settings also lets you choose which files are searched, remove them, and adjust how close a match has to be.

Models that can't use tools still get the matching passages, but they can't search again. With a small context, such as 4,096 tokens, there's only room for a few passages.

### Web search with local models

Ollama and Strata can't search the web, so the app uses [Exa](https://exa.ai) for them. You don't need an account. Without a key it uses Exa's free service, which has a limit that Exa doesn't publish. If you run into it, add a key to `server/.env` and restart:

```ini
EXA_API_KEY=...
```

Choose **Web Search** in the **+** menu to switch it on. The model decides whether to search, and a line under the answer tells you if it did. You need a model that can use tools.

- One question can use at most 8 searches and page visits.
- Results are cut to fit the context. A 4,096-token context is too small, so the app answers without searching and says so.
- Web pages can contain text that tries to mislead a model. That's why it can only open pages from its search results or links you wrote yourself, and never an address on your own network. Exa fetches the pages, not your server.
- Pictures in answers are shown as links, so nothing loads until you click.
- If you use a key, the server logs what each request cost. It doesn't log what was searched for.

### Backup and restore

Use the box icon in the sidebar. A backup is one compressed file with all your chats, their images and files, and your personas. It isn't encrypted, so anyone who has the file can read your chats.

It leaves out the files you indexed for searching and your settings, such as the chosen model. Your API keys aren't in it either, because the browser never has them.

Restoring only adds things. Nothing in the browser is replaced, so you can restore the same file twice or combine backups from two computers.

- Chats that are missing are added. Chats you already have get any messages they lack.
- Chats and messages you deleted after making the backup come back.
- If you already have a persona, yours is kept.
- A file used in a chat only comes back if the whole chat was missing.

The app checks the whole file first and refuses a damaged one. If the browser runs out of space partway, free some up and restore again. It picks up where it stopped.

## Scripts

| Where | Command | What it does |
| --- | --- | --- |
| root | `npm start` | Starts the server and the app together |
| root | `npm run test:browser` | Tests the whole app in Chrome |
| `server/` | `npm start` | Starts only the server |
| `openai-vue-app/` | `npm run dev` | Starts only the app |
| `openai-vue-app/` | `npm test` | Runs the unit tests, for the app and the server |
| `openai-vue-app/` | `npm run build` | Builds the app into `dist/` |
| `openai-vue-app/` | `npm run preview` | Serves that build, to try it out |

No test contacts a real AI service.

The browser tests take about five minutes. They need Google Chrome and [uv](https://docs.astral.sh/uv/), which downloads the Python packages the first time. To run only some of them, name them after `--`:

```bash
npm run test:browser -- -k web_search
```

They use ports 3999, 5199 and 11499, so you can leave the app running. They ignore your `.env` and talk to fake versions of Ollama, Strata and Exa. If a test fails, look for a screenshot in `browser-tests/failures/`.

## Updating dependencies

Run `npm install` or `npm update` in the project you want to change, and commit its `package.json` and `package-lock.json` together. For the browser tests, use `uv lock --upgrade --project browser-tests`. Don't edit the lockfiles by hand.

Then check that everything still works:

```bash
npm audit
npm audit --prefix server
npm audit --prefix openai-vue-app
npm test --prefix openai-vue-app
npm run build --prefix openai-vue-app
npm run test:browser
```

It's worth asking a real model something too, since the tests use fakes. `npm audit` doesn't cover Node.js itself or the two libraries that load from a CDN, see [Known limits](#known-limits).

## Layout

```text
openai-vue-app/          The app (Vue 3, Vite)
  src/
    App.vue              The chat itself, and most of the logic
    components/          Dialogs, the list of chats, images in questions
    composables/         Shared state: chats, models, personas, document search, backups
    directives/          Tooltips
    utils/               Storage, Markdown, reading documents, chat search
    assets/main.css      Colours, sizes and base styles
  tests/                 Unit tests, for the app and the server

server/                  The server (Express)
  routes/                Which address does what
  controllers/           Handle requests and responses
  services/              Talk to OpenAI, Ollama, Strata and Exa
  middleware/            Refuses requests from other websites
  config/                Models, personas and instructions
  utils/                 Chat history, token counts, address checks

browser-tests/           Tests of the whole app (Python, pytest, Playwright)
  servers/               The fake Ollama, Strata and Exa
```

`@` in an import means `openai-vue-app/src/`.

## API

These are the server's routes. The browser can only choose from the models and servers you've set up, and can't send an address of its own.

| Method | Path | What it does |
| --- | --- | --- |
| `POST` | `/api/chat` | Streams an answer |
| `GET` | `/api/models` | Lists the providers, the OpenAI models and the defaults |
| `GET` | `/api/models/:provider` | Lists the models on an Ollama or Strata server |
| `GET` | `/api/models/:provider/running` | Says which of them are loaded |
| `POST` | `/api/models/:provider/inspect` | Reads a model's context size and thinking options |
| `POST` | `/api/models/:provider/load` | Loads a model |
| `POST` | `/api/models/:provider/unload` | Unloads a model (Ollama only) |
| `POST` | `/api/title` | Makes a title for a chat |
| `POST` | `/api/embeddings` | Makes embeddings |
| `POST` | `/api/web/search` | Searches the web with Exa |
| `POST` | `/api/web/page` | Reads a web page through Exa |
| `POST` | `/api/image/generate-image` | Creates a picture |
| `POST` | `/api/image/edit-image` | Changes a picture of up to 25 MB |

## Configuration

Keys and addresses go in `server/.env`. The rest is in `server/config/`:

- `models.js` has the OpenAI models, with their limits and reasoning options. It also sets the default model, the cheaper model that writes titles, and how much chat history goes along with a question (100,000 tokens at most).
- `systemPrompt.js` has the rules sent with every persona, and the built-in personas.
- `personas.js` has the sampling settings a persona can use.
- `embeddings.js` has the embedding models. The app keeps the same list in `src/utils/embedders.js`, so change both.
- `contextInstructions.js` tells the model how to use documents and web results.

The defaults for document search are in `src/composables/useRag.js`. What you change in RAG Settings is saved in your browser.

## Data and privacy

Your chats, files, images and document index are stored in your browser's IndexedDB. Personas and settings are in its `localStorage`. The server has no database and keeps none of it.

This is what leaves your computer:

- Your chats, including their images and files, go to whichever provider answers. If you switch providers in the middle of a chat, the new one gets the earlier messages too.
- Requests to create or change a picture go to OpenAI.
- With Web Search on, a local model's search terms and the pages it opens go to Exa. The model bases those terms on your messages.
- With a remote Ollama or OpenAI making your embeddings, it gets the full text of the files you index. It also gets your questions while there are files to search, even if a local model answers them.

If you clear your browser's data for this site, your chats are gone unless you have a [backup](#backup-and-restore). The app asks the browser not to delete them when disk space runs low. The browser can refuse, and it can't be asked at all if you open the app over plain HTTP from another device.

## Known limits

- There is no login. Keep the app on your own computer or a network you trust. If you put a reverse proxy with its own login in front of the server, use HTTPS and have the proxy send `localhost` as the host name, because the server refuses other names.
- To host the built app elsewhere, your web server has to pass `/api` on to the server and send `.mjs` files as JavaScript.
- The library that reads `.docx` files (mammoth) and the code highlighting (Prism) load from a CDN when they're first needed. Without internet access, those two don't work.
- Scanned PDFs without a text layer can't be read.
- PDF.js, which reads PDFs, only supports current browsers.
- If you indexed HTML files, compact JSON or Chinese text with an early version of the app, remove those files and add them again. They're now split up better.

## Future development

Nothing here is built yet. It's roughly in order of priority.

1. **Basalt** as another provider.
2. **Folders** for chats.
3. **Show what was sent**: the exact instructions, history and settings behind an answer.
4. **Compare two models** on the same question. On one local server they may have to take turns.
5. **Mermaid diagrams**.
6. **LaTeX formulas**. The app currently tells models not to use them.

## License

MIT © Shawn Meister. See [LICENSE](LICENSE).
