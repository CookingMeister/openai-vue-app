import { isIP } from 'node:net'

// The API has no login, and every request it accepts can spend OpenAI credit or
// occupy an Ollama server. Only this app's own pages may call it: any other
// website open in the same browser can reach localhost too, and a plain HTML
// form can post here without the browser asking permission first.

// A site can point its own domain name at this machine and then count as the
// same origin. It cannot do that with "localhost" or a literal IP address.
const isTrustedHost = (host = '') => {
    const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
    return name === 'localhost' || isIP(name) !== 0
}

const isSameOrigin = ({ host, origin, 'sec-fetch-site': site }) => {
    // Set by the browser and out of a page's reach. "none" is a request the user
    // made directly, such as typing the address.
    if (site) return site === 'same-origin' || site === 'none'

    // Browsers leave it out on plain HTTP over a LAN, but still name the origin.
    if (origin) return URL.canParse(origin) && new URL(origin).host === host

    // Neither header: not a web page, so a command-line tool on this machine.
    return true
}

export const sameSiteOnly = (req, res, next) => {
    if (isTrustedHost(req.headers.host) && isSameOrigin(req.headers)) {
        next()
        return
    }

    res.status(403).json({ error: 'Requests from other websites are not allowed.' })
}
