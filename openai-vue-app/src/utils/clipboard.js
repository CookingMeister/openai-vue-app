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

// The text of each cell, on one line.
const tableRows = (table) =>
    [...table.rows].map((row) =>
        [...row.cells].map((cell) => {
            const copy = cell.cloneNode(true)
            copy.querySelectorAll('br').forEach((br) => br.replaceWith(' '))
            return copy.textContent.replace(/\s+/g, ' ').trim()
        }),
    )

// Emoji and East Asian characters take the room of two others in a fixed-width font.
const WIDE = /\p{Emoji_Presentation}|\uFE0F|[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFF00-\uFF60]/u
const textWidth = (text) =>
    [...new Intl.Segmenter().segment(text)].reduce(
        (width, { segment }) => width + (WIDE.test(segment) ? 2 : 1),
        0,
    )

// A Markdown table whose columns are filled up with spaces, so that they also line up in a
// plain text editor. `aligns` holds 'right', 'center' or nothing for each column.
export const alignedTable = (rows, aligns = []) => {
    const cells = rows.map((row) => row.map((text) => text.replaceAll('|', '\\|')))
    const widths = cells[0].map((_, column) =>
        Math.max(3, ...cells.map((row) => textWidth(row[column] ?? ''))),
    )
    const line = (row) => `| ${row.join(' | ')} |`

    const [head, ...body] = cells.map((row) =>
        line(
            widths.map((width, column) => {
                const text = row[column] ?? ''
                const room = width - textWidth(text)
                const before = { right: room, center: Math.floor(room / 2) }[aligns[column]] ?? 0
                return ' '.repeat(before) + text + ' '.repeat(room - before)
            }),
        ),
    )
    const rule = line(
        widths.map((width, column) => {
            const align = aligns[column]
            const start = align === 'center' ? ':' : '-'
            const end = align === 'center' || align === 'right' ? ':' : '-'
            return start + '-'.repeat(width - 2) + end
        }),
    )
    return [head, rule, ...body].join('\n')
}

// As a real table for programs that take one, such as Word, Excel and mail, and as text
// for the others.
export const writeTable = async (table) => {
    const rows = tableRows(table)
    const aligns = [...table.rows[0].cells].map((cell) => cell.getAttribute('align'))
    // Excel would start a new row at a line break.
    const html = table.outerHTML.replaceAll('<br>', '<br style="mso-data-placement:same-cell">')

    try {
        await navigator.clipboard.write([
            new ClipboardItem({
                'text/plain': new Blob([alignedTable(rows, aligns)], { type: 'text/plain' }),
                'text/html': new Blob([html], { type: 'text/html' }),
            }),
        ])
    } catch {
        // Only text can be copied this way, and spreadsheets split that at tabs.
        await writeClipboard(rows.map((row) => row.join('\t')).join('\n'))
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
