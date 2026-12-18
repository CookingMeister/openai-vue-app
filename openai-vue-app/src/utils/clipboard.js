// Clipboard helpers.

// Errors are display-only and kept apart from `content`, so they are never sent
// to the model as an answer. Copying takes both: what is on screen.
export const messageCopyText = (msg) => [msg.content, msg.errorText].filter(Boolean).join('\n\n')

// Selects the text in an off-screen field and uses the old copy command, then
// hands focus back to whatever had it.
const copyViaSelection = (text) => {
    const previous = document.activeElement
    const field = document.createElement('textarea')

    field.value = text
    field.readOnly = true
    field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0'
    document.body.appendChild(field)

    try {
        field.focus({ preventScroll: true })
        field.select()

        if (!document.execCommand?.('copy')) {
            throw new Error('Clipboard access blocked by the browser.')
        }
    } finally {
        field.remove()
        previous?.focus({ preventScroll: true })
    }
}

export const writeClipboard = async (text) => {
    if (!text) throw new Error('No text to copy.')

    try {
        await navigator.clipboard.writeText(text)
    } catch {
        // Some browsers block the Clipboard API on plain HTTP LAN origins.
        copyViaSelection(text)
    }
}
