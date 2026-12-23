import axios from 'axios'
import FormData from 'form-data'

// Image model. GPT Image models always return base64, never a hosted URL, so the
// client stores the bytes in IndexedDB and renders a local blob url. OpenAI retires
// them after a year or two, and then every request fails.
const IMAGE_MODEL = 'gpt-image-2.6-sunburst'
const IMAGE_FORMAT = 'png'

// What the app offers, all of which the model accepts. The client picks from the same lists, but a
// request body is untrusted input and an unknown value makes OpenAI reject the
// whole call, so anything unrecognised falls back to the default here.
// Other sizes work too, if both edges are multiples of 16 and at most 3840, the
// ratio is between 1:3 and 3:1, and there are 655,360 to 8,294,400 pixels.
export const IMAGE_SIZES = [
    'auto', '1024x1024', '1536x1024', '1024x1536', '1536x864', '864x1536',
    '2048x2048', '2560x1440', '1440x2560',
]
export const IMAGE_QUALITIES = ['auto', 'low', 'medium', 'high']

const DEFAULT_SIZE = '1024x1024'
const DEFAULT_QUALITY = 'auto'

const pick = (allowed, value, fallback) => (allowed.includes(value) ? value : fallback)

const GENERATION_URL = 'https://api.openai.com/v1/images/generations'
const EDIT_URL = 'https://api.openai.com/v1/images/edits'

const authHeaders = () => ({
    Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
})

// Both endpoints report failures the same way; keep one reader for them.
const upstreamError = (response) =>
    response.data?.error?.message || `Image request failed (${response.status})`

// The settings are the ones OpenAI used, which with "auto" only it knows.
const readImage = ({ status, data }, prompt) => {
    if (status >= 400) {
        throw new Error(upstreamError({ status, data }))
    }

    const item = data?.data?.[0]

    if (!item?.b64_json) {
        throw new Error('No image returned.')
    }

    return {
        b64_json: item.b64_json,
        format: IMAGE_FORMAT,
        prompt,
        model: data.model ?? IMAGE_MODEL,
        size: data.size,
        quality: data.quality,
        usage: data.usage,
    }
}

const generateImage = async (prompt, { size, quality, signal } = {}) => {
    const response = await axios.post(
        GENERATION_URL,
        {
            model: IMAGE_MODEL,
            prompt,
            n: 1,
            size: pick(IMAGE_SIZES, size, DEFAULT_SIZE),
            quality: pick(IMAGE_QUALITIES, quality, DEFAULT_QUALITY),
            output_format: IMAGE_FORMAT,
        },
        {
            headers: { ...authHeaders(), 'Content-Type': 'application/json' },
            signal,
            validateStatus: () => true,
        },
    )

    return readImage(response, prompt)
}

// Reworks the whole frame, which is what the "iterate on this image" flow wants.
const editImage = async (image, prompt, { size, quality, signal } = {}) => {
    const formData = new FormData()

    formData.append('model', IMAGE_MODEL)
    formData.append('image', image.buffer, {
        filename: image.originalname || 'image.png',
        contentType: image.mimetype || 'image/png',
    })

    formData.append('prompt', prompt)
    formData.append('n', '1')
    formData.append('size', pick(IMAGE_SIZES, size, DEFAULT_SIZE))
    formData.append('quality', pick(IMAGE_QUALITIES, quality, DEFAULT_QUALITY))

    const response = await axios.post(EDIT_URL, formData, {
        headers: { ...authHeaders(), ...formData.getHeaders() },
        signal,
        validateStatus: () => true,
        // A 1024x1024 png round trip is comfortably over the default limits.
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
    })

    return readImage(response, prompt)
}

export default {
    generateImage,
    editImage,
    IMAGE_MODEL,
    IMAGE_FORMAT,
    IMAGE_SIZES,
    IMAGE_QUALITIES,
}
