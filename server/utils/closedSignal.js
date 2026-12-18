// Aborts when the browser drops the request, such as when the user presses Stop,
// so that Ollama does not keep working on something nobody is waiting for.
// Closing after a finished answer aborts too, which by then has no effect.
export const closedSignal = (res) => {
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    return controller.signal
}

export default closedSignal
