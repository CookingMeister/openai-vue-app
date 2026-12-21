import imageService from '../services/imageService.js'

const generateImage = async (req, res) => {
    try {
        const { prompt, size, quality } = req.body || {}

        if (!prompt?.trim()) {
            return res.status(400).json({ error: 'prompt is required' })
        }

        const data = await imageService.generateImage(prompt, { size, quality })
        res.json(data)
    } catch (error) {
        console.error('Image generation error:', error.message)
        res.status(500).json({ error: error.message })
    }
}

const editImage = async (req, res) => {
    try {
        const image = req.file
        // Multipart, so size and quality arrive as text fields beside the file.
        const { prompt, size, quality } = req.body || {}

        if (!image) {
            return res.status(400).json({ error: 'image file is required' })
        }

        if (!prompt?.trim()) {
            return res.status(400).json({ error: 'prompt is required' })
        }

        const data = await imageService.editImage(image, prompt, { size, quality })
        res.json(data)
    } catch (error) {
        console.error('Image edit error:', error.message)
        res.status(500).json({ error: error.message })
    }
}

export default { generateImage, editImage }
