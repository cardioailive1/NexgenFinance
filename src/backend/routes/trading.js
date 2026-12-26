'use strict';
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const c = require('../controllers/tradingController');

const router = express.Router();
router.use(requireAuth);
// Cross-site pages cannot set this header without a CORS preflight, which is refused.
router.use((req, res, next) => (req.method === 'GET' || req.get('X-NX-Trade') === '1' ? next() : res.status(403).json({ error: 'Request refused' })));

router.get('/status', c.status);
router.post('/access-request', c.requestAccess);
router.post('/connect', c.connect);
router.post('/disconnect', c.disconnect);
router.post('/limits', c.setLimits);
router.get('/portfolio', c.portfolio);
router.get('/market', c.market);
router.get('/backtest', c.runBacktest);
router.post('/proposals', c.createProposal);
router.post('/proposals/:id/approve', c.approve);
router.post('/halt', c.halt);
router.get('/admin/users', c.adminUsers);
router.post('/admin/settings', c.adminSettings);
router.post('/admin/approve', c.adminApprove);

module.exports = router;
