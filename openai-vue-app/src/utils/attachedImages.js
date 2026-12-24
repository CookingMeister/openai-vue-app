// Images that come with a question.
//
// Each one is drawn anew before it is stored or sent. That makes it small enough for
// every provider and leaves out what a camera writes into a file, such as the place. It
// also turns formats that a local server may not know into PNG or JPEG.

export const MAX_IMAGES = 6

// Strata accepts requests of 8 MB as it comes. This many of these fit, with the third
// that sending them as text adds.
export const MAX_IMAGE_BYTES = 900000

// The images of a whole request, with those of earlier questions.
export const LOCAL_IMAGE_BYTES = MAX_IMAGES * MAX_IMAGE_BYTES
export const OPENAI_IMAGE_BYTES = 30000000

// Text in a screenshot stays readable, and larger ones mostly cost more.
const MAX_EDGE = 2048

// Tried in turn until one is small enough. PNG keeps text sharp, but takes far too much
// for a photo.
const AS_PNG = { edge: MAX_EDGE, type: 'image/png' }
const AS_JPEG = [
    { edge: MAX_EDGE, type: 'image/jpeg', quality: 0.9 },
    { edge: MAX_EDGE, type: 'image/jpeg', quality: 0.75 },
    { edge: 1536, type: 'image/jpeg', quality: 0.75 },
    { edge: 1024, type: 'image/jpeg', quality: 0.75 },
]

const draw = (bitmap, { edge, type, quality }) => {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))

    const context = canvas.getContext('2d')
    if (type === 'image/jpeg') {
        // It has no transparency, which would turn black.
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
    }
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    return new Promise((resolve) => {
        canvas.toBlob(
            (blob) => resolve({ blob, width: canvas.width, height: canvas.height }),
            type,
            quality,
        )
    })
}

export const prepareImage = async (file) => {
    let bitmap
    try {
        bitmap = await createImageBitmap(file)
    } catch {
        throw new Error('This browser cannot read it as an image.')
    }

    try {
        let result
        for (const attempt of file.type === 'image/jpeg' ? AS_JPEG : [AS_PNG, ...AS_JPEG]) {
            result = await draw(bitmap, attempt)
            if (!result.blob) throw new Error('It is too large to be read.')
            if (result.blob.size <= MAX_IMAGE_BYTES) break
        }
        return result
    } finally {
        bitmap.close()
    }
}

// How OpenAI counts most models: by squares of 32 pixels, and a fifth more. Local models
// differ, many of them taking less.
export const estimateImageTokens = (images = []) =>
    images.reduce(
        (sum, { width, height }) =>
            sum + Math.ceil(Math.ceil(width / 32) * Math.ceil(height / 32) * 1.2),
        0,
    )

const toDataUrl = async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    // In pieces, as a call takes only so many arguments.
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    }
    return `data:${blob.type};base64,${btoa(binary)}`
}

// The messages to send, with the images themselves in place of what is known about them.
// The newest go first, as long as there is room. The server tells the model how many are
// left out of a message.
export const withImageData = async (messages, { readBlob, maxBytes }) => {
    const out = []
    let room = maxBytes

    for (const { role, content, images = [] } of [...messages].reverse()) {
        const data = []

        for (const image of images) {
            const blob = await readBlob(image)
            if (!blob || blob.size > room) continue

            room -= blob.size
            data.push(await toDataUrl(blob))
        }

        const leftOut = images.length - data.length
        out.unshift({
            role,
            content,
            ...(data.length ? { images: data } : {}),
            ...(leftOut ? { imagesLeftOut: leftOut } : {}),
        })
    }

    return out
}
