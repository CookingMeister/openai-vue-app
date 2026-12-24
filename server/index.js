import express from 'express'
import dotenv from 'dotenv'

import chatRoutes from './routes/chat.js'
import imageRoutes from './routes/image.js'
import modelRoutes from './routes/models.js'
import titleRoutes from './routes/title.js'
import embeddingRoutes from './routes/embeddings.js'
import webRoutes from './routes/web.js'
import { sameSiteOnly } from './middleware/sameSiteOnly.js'

dotenv.config()

const app = express()
const PORT = process.env.PORT || 3000
// This machine only, unless the server's owner opens it up on purpose.
const HOST = process.env.HOST || '127.0.0.1'

app.use((req, res, next) => {
    console.log(`${req.method} ${req.url}`)
    next()
})

// Ahead of the body parsers, so a refused request is never read.
app.use(sameSiteOnly)

// A question can carry images, and so can the ones before it. The app sends at most
// about 40 MB of them.
app.use('/api/chat', express.json({ limit: '64mb' }))

// The default 100kb cap is far too small here: the history budget alone allows
// ~100k tokens, and an embedding batch of 64 prose chunks clears it easily.
app.use(express.json({ limit: '10mb' }))

app.use('/api/chat', chatRoutes)
app.use('/api/image', imageRoutes)
app.use('/api/models', modelRoutes)
app.use('/api/title', titleRoutes)
app.use('/api/embeddings', embeddingRoutes)
app.use('/api/web', webRoutes)

// Express recognises an error handler by its four arguments. Body-parser errors
// carry their own status (413 for an oversized request, 400 for bad JSON).
app.use((err, req, res, next) => {
    console.error(err.stack)
    res.status(err.status || 500).json({ error: err.message })
})

app.listen(PORT, HOST, () => {
    console.log(`✅ Backend proxy server running on http://${HOST}:${PORT}`)
})
