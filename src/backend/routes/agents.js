'use strict';
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { reportLimiter } = require('../middleware/rateLimit');
const ctrl = require('../controllers/agentController');

const router = express.Router();
router.use(requireAuth);
router.post('/run', reportLimiter, ctrl.runValidation, ctrl.run);
router.get('/metrics', ctrl.getMetrics);

module.exports = router;
