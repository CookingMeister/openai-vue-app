import express from 'express'
import modelController from '../controllers/modelController.js'

import { discover, inspectModel } from '../services/ollama.js'

const router = express.Router()
router.get('/:provider', discover)
router.post('/:provider/inspect', inspectModel)

router.get('/', modelController.handleList)

export default router
