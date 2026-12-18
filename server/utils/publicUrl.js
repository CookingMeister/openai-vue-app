import { isIP } from 'node:net'

const MAX_URL_LENGTH = 2048

// Names that only mean something on a home or company network.
const PRIVATE_NAME =
    /(^|\.)(localhost|local|lan|home|internal|intranet|corp|private|home\.arpa|ts\.net)$/

// Whether an address is an ordinary public web page. Anything else is kept from
// the search service, which has no business knowing what is on this network.
// Numeric addresses are refused altogether: no page worth reading needs one.
export const isPublicUrl = (value) => {
    if (typeof value !== 'string' || value.length > MAX_URL_LENGTH) return false
    if (!URL.canParse(value)) return false

    const { protocol, username, password, hostname } = new URL(value)
    const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')

    return (
        ['http:', 'https:'].includes(protocol) &&
        !username &&
        !password &&
        isIP(host) === 0 &&
        host.includes('.') &&
        !PRIVATE_NAME.test(host)
    )
}

export default isPublicUrl
