'use strict';
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const c = require('../controllers/billingController');

const router = express.Router();
router.post('/webhook', c.webhook); // Stripe: the signature is the proof
router.use(requireAuth);
// Cross-site pages cannot set this header without a CORS preflight, which is refused.
router.use((req, res, next) => (req.method === 'GET' || req.get('X-NX-Trade') === '1' ? next() : res.status(403).json({ error: 'Request refused' })));
router.get('/status', c.status);
router.post('/checkout', c.checkout);
router.post('/portal', c.portal);

module.exports = router;
