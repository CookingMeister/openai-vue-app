import express from 'express'
import webController from '../controllers/webController.js'

const router = express.Router()

router.post('/search', webController.search)
router.post('/page', webController.readPage)

export default router
