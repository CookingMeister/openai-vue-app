import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import axios from '../../server/node_modules/axios/index.js'
import imageController from '../../server/controllers/imageController.js'
import images from '../../server/services/imageService.js'
import { createImageStats, statsRows } from '../src/utils/responseStats.js'
import { IMAGE_QUALITIES, IMAGE_SIZES } from '../src/composables/useImageSettings.js'

const reply = { status: 200, data: { data: [{ b64_json: 'aGk=' }] } }
const values = (options) => options.map((o) => o.value)

test('the picker and the server offer the same sizes and qualities', () => {
    assert.deepEqual(values(IMAGE_SIZES), images.IMAGE_SIZES)
    assert.deepEqual(values(IMAGE_QUALITIES), images.IMAGE_QUALITIES)
})

test('every size is one the model accepts', () => {
    for (const size of images.IMAGE_SIZES.filter((s) => s !== 'auto')) {
        const [width, height] = size.split('x').map(Number)
        const pixels = width * height

        assert.ok(width % 16 === 0 && height % 16 === 0, size)
        assert.ok(Math.max(width, height) <= 3840, size)
        assert.ok(Math.max(width, height) / Math.min(width, height) <= 3, size)
        assert.ok(pixels >= 655360 && pixels <= 8294400, size)
    }
})

test('an image is generated with a current model and only known settings', async (t) => {
    const post = t.mock.method(axios, 'post', async () => reply)
    const { b64_json: bytes } = await images.generateImage('a boat', { size: '1x1', quality: 'high' })
    const [url, body] = post.mock.calls[0].arguments

    assert.equal(bytes, 'aGk=')
    assert.match(url, /\/images\/generations$/)
    assert.equal(body.model, images.IMAGE_MODEL)
    assert.notEqual(body.model, 'gpt-image-1', 'shut down in October 2026')
    assert.equal(body.size, '1024x1024')
    assert.equal(body.quality, 'high')
})

test('an edit sends the image, the instruction and the settings', async (t) => {
    const post = t.mock.method(axios, 'post', async () => reply)
    const image = { buffer: Buffer.from('pixels'), originalname: 'image.png', mimetype: 'image/png' }
    await images.editImage(image, 'make it red', { size: '1536x1024', quality: 'low' })
    const [url, form] = post.mock.calls[0].arguments
    const sent = form.getBuffer().toString()

    assert.match(url, /\/images\/edits$/)
    for (const [name, value] of [['model', images.IMAGE_MODEL], ['prompt', 'make it red'], ['size', '1536x1024'], ['quality', 'low']]) {
        assert.ok(sent.includes(`name="${name}"\r\n\r\n${value}\r\n`), name)
    }
    assert.match(sent, /name="image"; filename="image.png"\r\nContent-Type: image\/png\r\n\r\npixels/)
    assert.doesNotMatch(sent, /name="mask"/)
})

test('the stats show what OpenAI used and counted, and leave out what it did not say', async (t) => {
    const usage = { input_tokens: 1050, output_tokens: 2000, input_tokens_details: { image_tokens: 1040, text_tokens: 10 } }
    const data = { ...reply.data, model: 'gpt-image-x', size: '1536x864', quality: 'low', usage }
    t.mock.method(axios, 'post', async () => ({ status: 200, data }))
    const rows = (response) =>
        Object.fromEntries(statsRows(createImageStats(response, Date.now() - 3000)).flat().map((r) => [r.label, r.value]))

    const full = rows(await images.generateImage('a boat', { size: 'auto' }))
    assert.deepEqual(full, {
        Model: 'GPT-image-x', Size: '1536 × 864', Quality: 'Low',
        'Input tokens': (1050).toLocaleString(), 'Output tokens': (2000).toLocaleString(),
        'Source image tokens': (1040).toLocaleString(), 'Total tokens': (3050).toLocaleString(),
        'Time to complete': '3.0s',
    })
    assert.deepEqual(Object.keys(rows({ model: 'gpt-image-x' })), ['Model', 'Time to complete'])
})

test('OpenAI is told to stop when the user does', async (t) => {
    const settings = { size: 'auto', quality: 'low' }
    const requests = [
        [imageController.generateImage, { body: { prompt: 'a boat', ...settings } }],
        [imageController.editImage, { body: { prompt: 'make it red', ...settings }, file: { buffer: Buffer.from('pixels') } }],
    ]
    const errors = t.mock.method(console, 'error', () => {})

    for (const [handle, req] of requests) {
        let config
        t.mock.method(axios, 'post', (url, body, options) => {
            config = options
            return new Promise((resolve, reject) => {
                options.signal.addEventListener('abort', () => reject(new Error('canceled')))
            })
        })
        const res = Object.assign(new EventEmitter(), {
            status: () => assert.fail('answered a request that is gone'),
            json: () => assert.fail('answered a request that is gone'),
        })

        const done = handle(req, res)
        assert.equal(config.signal.aborted, false)
        res.emit('close')
        await done
        assert.equal(config.signal.aborted, true)
    }

    assert.equal(errors.mock.callCount(), 0)
})

test('the reason OpenAI gives for a failure reaches the user', async (t) => {
    const message = 'The model does not exist'
    t.mock.method(axios, 'post', async () => ({ status: 404, data: { error: { message } } }))

    await assert.rejects(images.generateImage('a boat'), /does not exist/)
})
