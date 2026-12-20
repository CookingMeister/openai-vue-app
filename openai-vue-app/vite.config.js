import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// PDF.js fetches its character maps by name while it reads a file, so they need
// fixed addresses rather than the hashed ones that imported files get.
const pdfCharacterMaps = () => {
    const folder = new URL('./node_modules/pdfjs-dist/cmaps/', import.meta.url)
    const names = new Set(readdirSync(folder))
    const read = (name) => readFileSync(new URL(name, folder))

    return {
        name: 'pdf-character-maps',
        configureServer({ middlewares }) {
            middlewares.use('/pdfjs-cmaps', (req, res, next) => {
                const name = req.url.slice(1)
                if (names.has(name)) res.end(read(name))
                else next()
            })
        },
        generateBundle() {
            for (const name of names) {
                this.emitFile({ type: 'asset', fileName: `pdfjs-cmaps/${name}`, source: read(name) })
            }
        },
    }
}

export default defineConfig({
    plugins: [vue(), pdfCharacterMaps()],
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./src', import.meta.url)),
        },
    },
    server: {
        port: 5173,
        proxy: {
            '/api': {
                target: 'http://127.0.0.1:3000',
                // The backend compares the page's origin with the Host header, so
                // it has to see the one the browser sent.
                changeOrigin: false,
            },
        },
    },
})
