import modelService from '../services/modelService.js'
import { discover, inspectModel, loadModel, readRunning } from '../services/ollama.js'
import {
    discoverCompatible,
    inspectCompatible,
    isCompatible,
    loadCompatible,
    readCompatibleRunning,
} from '../services/openaiCompatible.js'

const handleList = (req, res) => {
    // Revalidate on every load so a model added to the registry shows up after
    // a server restart; Express's ETag turns unchanged fetches into a 304.
    res.set('Cache-Control', 'no-cache')
    res.json(modelService.getRegistry())
}

const forProvider = (compatible, ollama) => (req, res) =>
    isCompatible(req.params.provider) ? compatible(req, res) : ollama(req, res)

const handleDiscover = forProvider(discoverCompatible, discover)

const handleRunning = forProvider(readCompatibleRunning, readRunning)

const handleInspect = forProvider(inspectCompatible, inspectModel)

const handleLoad = forProvider(loadCompatible, loadModel)

export default { handleList, handleDiscover, handleRunning, handleInspect, handleLoad }
