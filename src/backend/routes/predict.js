'use strict';
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const c = require('../controllers/predictController');

const router = express.Router();
router.use(requireAuth);
// Cross-site pages cannot set this header without a CORS preflight, which is refused.
router.use((req, res, next) => (req.method === 'GET' || req.get('X-NX-Trade') === '1' ? next() : res.status(403).json({ error: 'Request refused' })));

router.get('/status', c.status);
router.get('/markets', c.markets);
router.get('/markets/:id', c.detail);
router.get('/portfolio', c.portfolio);
router.post('/orders', c.order);
router.post('/orders/:id/cancel', c.cancel);
router.post('/admin/markets', c.create);
router.post('/admin/markets/:id/settle', c.settle);
router.post('/admin/halt', c.halt);
router.post('/admin/suspend', c.suspend);

module.exports = router;
