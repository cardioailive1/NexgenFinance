'use strict';
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const c = require('../controllers/tradingController');
const ib = require('../controllers/ibkrController');

const { requireTrading } = require('../services/billing/entitlements');

const router = express.Router();
router.use(requireAuth);
// Cross-site pages cannot set this header without a CORS preflight, which is refused.
router.use((req, res, next) => (req.method === 'GET' || req.get('X-NX-Trade') === '1' ? next() : res.status(403).json({ error: 'Request refused' })));

router.get('/status', c.status);
router.post('/access-request', c.requestAccess);
router.post('/connect', requireTrading, c.connect);
router.post('/disconnect', c.disconnect);
router.post('/limits', c.setLimits);
router.get('/portfolio', c.portfolio);
router.get('/market', c.market);
router.get('/backtest', c.runBacktest);
router.post('/proposals', requireTrading, c.createProposal);
router.post('/proposals/:id/approve', requireTrading, c.approve);
router.post('/halt', c.halt);
router.get('/admin/users', c.adminUsers);
router.post('/admin/settings', c.adminSettings);
router.post('/admin/approve', c.adminApprove);
router.get('/admin/records', c.adminRecords);
router.get('/disclosures', c.disclosures);
router.post('/disclosures/accept', c.acceptDisclosure);

router.get('/ibkr/status', ib.status);
router.post('/ibkr/connect', requireTrading, ib.connectStart);
router.get('/ibkr/callback', ib.callback);
router.post('/ibkr/limits', ib.setLimits);
router.get('/ibkr/contracts', ib.findContracts);
router.get('/ibkr/portfolio', ib.portfolio);
router.post('/ibkr/proposals', requireTrading, ib.createProposal);
router.post('/ibkr/proposals/:id/approve', requireTrading, ib.approve);
router.post('/ibkr/proposals/:id/reply', requireTrading, ib.reply);

module.exports = router;
