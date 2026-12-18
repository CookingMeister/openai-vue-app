import modelService from '../services/modelService.js'
import { discover, inspectModel } from '../services/ollama.js'

const handleList = (req, res) => {
    // Revalidate on every load so a model added to the registry shows up after
    // a server restart; Express's ETag turns unchanged fetches into a 304.
    res.set('Cache-Control', 'no-cache')
    res.json(modelService.getRegistry())
}

const handleDiscover = (req, res) => discover(req, res)

const handleInspect = (req, res) => inspectModel(req, res)

export default { handleList, handleDiscover, handleInspect }
