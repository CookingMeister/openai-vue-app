import express from 'express'
import modelController from '../controllers/modelController.js'

import { discover } from '../services/ollama.js'

const router = express.Router()
router.get('/:provider', discover)

router.get('/', modelController.handleList)

export default router
