// Token estimation
//
// Deliberately duplicated on the client (src/composables/useTokens.js) rather
// than imported across the package boundary: server and frontend are separate
// npm packages with separate node_modules, and a relative import across them
// breaks the moment the server is deployed on its own. The formula is
// short and must stay identical in both places -- change one, change the other.

// The set matched by \s in a JS regex, so words are the same as those of a
// split(/\s+/).
const isWhitespaceCode = (code) =>
    code === 0x20 || // space -- first because it dominates real text
    (code >= 0x09 && code <= 0x0d) || // tab, LF, VT, FF, CR
    (code >= 0x2000 &&
        (code <= 0x200a ||
            code === 0x2028 ||
            code === 0x2029 ||
            code === 0x202f ||
            code === 0x205f ||
            code === 0x3000 ||
            code === 0xfeff)) ||
    code === 0xa0 ||
    code === 0x1680

// Characters of scripts written without spaces, such as Chinese and Japanese, and
// halves of emoji: about a token each.
const FIRST_WIDE_CODE = 0x2e80

// Longer than nearly every word. What goes past this is a long number, a key or
// the like, where a token covers far fewer characters.
const ORDINARY_WORD = 12

const isDigitCode = (code) => code >= 0x30 && code <= 0x39

const isSymbolCode = (code) =>
    code < 0x80 &&
    !((code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a) || isDigitCode(code))

// Measures text in tenths of a token, in one pass over a window of the string:
// 1.3 tokens per word, and more for what is not made of ordinary words, such as
// the parts of code and addresses between symbols. Counting words alone took a
// page of compact JSON or Chinese for a token or two. The figures were set against
// the Qwen tokenizer: prose comes out up to a fifth high, code and tables up to a
// quarter low.
//
// Whole tenths, so that the measures of two parts add up to exactly that of
// both joined by whitespace. No copies or strings per word: this runs over every
// history message on each keystroke.
export const measureText = (text, end = text.length) => {
    let tenths = 0
    let run = 0
    let previous = 0

    for (let i = 0; i < end; i += 1) {
        const code = text.charCodeAt(i)

        if (isWhitespaceCode(code)) {
            run = 0
        } else if (code >= FIRST_WIDE_CODE) {
            run = 0
            tenths += 10
        } else {
            run += 1

            if (run === 1) {
                tenths += 13
            } else if (isSymbolCode(previous) && code !== previous) {
                // Not for a line of dashes, which is cheap.
                tenths += 12
                run = 2
            } else if (isDigitCode(code)) {
                // Many models read numbers digit by digit.
                tenths += 10
            } else if (run > ORDINARY_WORD) {
                tenths += 6
            }
        }

        previous = code
    }

    return tenths
}

const toTokens = (tenths) => (tenths > 0 ? Math.max(1, Math.round(tenths / 10)) : 0)

export const estimateTokens = (text) => {
    if (!text) return 0
    const str = typeof text === 'string' ? text : String(text)
    return Math.max(1, toTokens(measureText(str)))
}

export default estimateTokens
