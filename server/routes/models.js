import express from 'express'
import modelController from '../controllers/modelController.js'

const router = express.Router()

router.get('/', modelController.handleList)
router.get('/:provider', modelController.handleDiscover)
router.get('/:provider/running', modelController.handleRunning)
router.post('/:provider/inspect', modelController.handleInspect)
router.post('/:provider/load', modelController.handleLoad)
router.post('/:provider/unload', modelController.handleUnload)

export default router
