// Keep display-only errors out of the history sent to the next model.
export const messageCopyText = msg => msg.errorText || msg.content || ''

export async function writeClipboard(text) {
    if (!text) throw new Error('No text to copy.')
    try {
        await navigator.clipboard.writeText(text)
        return
    } catch {
        // Some browsers block the Clipboard API on plain HTTP LAN origins.
    }
    const previous = document.activeElement
    const field = document.createElement('textarea')
    field.value = text
    field.readOnly = true
    field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0'
    document.body.appendChild(field)
    try {
        field.focus({ preventScroll: true })
        field.select()
        if (!document.execCommand?.('copy')) throw new Error('Clipboard access blocked by the browser.')
    } finally {
        field.remove()
        previous?.focus({ preventScroll: true })
    }
}
