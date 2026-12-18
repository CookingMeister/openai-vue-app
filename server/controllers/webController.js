import webSearchService from '../services/webSearchService.js'

const run = (action) => async (req, res) => {
    try {
        await action(req, res)
    } catch (error) {
        console.error('Web request failed:', error.message)

        if (res.headersSent) {
            res.end()
            return
        }

        res.status(500).json({ error: error.message })
    }
}

export default {
    search: run(webSearchService.search),
    readPage: run(webSearchService.readPage),
}
