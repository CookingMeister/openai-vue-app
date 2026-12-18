import test from 'node:test'
import assert from 'node:assert/strict'

import { sameSiteOnly } from '../../server/middleware/sameSiteOnly.js'

// Resolves to "allowed", or to the status the request was refused with.
const check = (headers) => {
    let outcome
    const res = {
        status(code) {
            outcome = code
            return this
        },
        json() {},
    }

    sameSiteOnly({ headers }, res, () => {
        outcome = 'allowed'
    })
    return outcome
}

const host = 'localhost:5173'

test('the app itself and command-line tools are allowed', () => {
    assert.equal(check({ host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' }), 'allowed')
    assert.equal(check({ host, 'sec-fetch-site': 'none' }), 'allowed')
    assert.equal(check({ host: '127.0.0.1:3000' }), 'allowed')
    assert.equal(check({ host: '[::1]:3000' }), 'allowed')
    // Over a LAN address browsers send no Sec-Fetch-Site.
    assert.equal(check({ host: '10.0.0.5:5173', origin: 'http://10.0.0.5:5173' }), 'allowed')
})

test('other websites are refused, including other ports on this machine', () => {
    assert.equal(check({ host, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }), 403)
    assert.equal(check({ host, 'sec-fetch-site': 'cross-site' }), 403)
    assert.equal(check({ host, origin: 'http://localhost:8080', 'sec-fetch-site': 'same-site' }), 403)
    assert.equal(check({ host, origin: 'https://evil.example' }), 403)
    assert.equal(check({ host, origin: 'null' }), 403)
})

test('a domain name pointed at this machine is refused', () => {
    const rebound = 'evil.example:3000'

    assert.equal(check({ host: rebound, origin: `http://${rebound}`, 'sec-fetch-site': 'same-origin' }), 403)
    assert.equal(check({}), 403)
})
