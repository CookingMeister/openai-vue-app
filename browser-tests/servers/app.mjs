// Serves the front end with its own Vite config, on a spare port and pointed at
// the test backend, so a running development server is left alone.
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const { APP_PORT, BACKEND_URL, CACHE_DIR } = process.env

const root = fileURLToPath(new URL('../../openai-vue-app', import.meta.url))
const require = createRequire(`${root}/package.json`)
const { createServer } = await import(pathToFileURL(require.resolve('vite')))

const server = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    cacheDir: CACHE_DIR,
    server: {
        host: '127.0.0.1',
        port: Number(APP_PORT),
        strictPort: true,
        proxy: { '/api': { target: BACKEND_URL } },
    },
})

await server.listen()
