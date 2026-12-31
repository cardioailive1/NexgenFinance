'use strict';
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const c = require('../controllers/predictController');
const r = require('../controllers/predictComplianceController');
const v = require('../controllers/predictRevenueController');

const { requireTrading } = require('../services/billing/entitlements');

const router = express.Router();
// Server-to-server: no sign-in or page header; the signature is the proof.
router.post('/webhooks/provider', r.webhook);
// Institutions: their API key is the proof.
router.get('/data/markets', v.dataMarkets);
router.get('/data/trades', v.dataTrades);
router.use(requireAuth);
// Cross-site pages cannot set this header without a CORS preflight, which is refused.
router.use((req, res, next) => (req.method === 'GET' || req.get('X-NX-Trade') === '1' ? next() : res.status(403).json({ error: 'Request refused' })));

router.get('/status', c.status);
router.get('/markets', c.markets);
router.get('/markets/:id', c.detail);
router.get('/portfolio', c.portfolio);
router.post('/orders', requireTrading, c.order);
router.post('/orders/:id/cancel', c.cancel);
router.post('/admin/markets', c.create);
router.post('/admin/markets/:id/settle', c.settle);
router.post('/admin/halt', c.halt);
router.post('/admin/suspend', c.suspend);

router.get('/daily', r.daily);
// Test and live modes.
router.post('/identity', r.verify);
router.post('/disclosures', r.accept);
router.post('/deposits', requireTrading, r.deposit);
router.post('/withdrawals', r.withdraw);
router.post('/protection', r.protect);
router.get('/admin/compliance', r.overview);
router.get('/admin/records', r.records);
router.post('/admin/identity/:uid', r.decideIdentity);
router.post('/admin/withdrawals/:id', r.decideWithdrawal);
router.post('/admin/proposals/:id', r.decideMarket);
router.post('/admin/markets/:id/halt', r.haltMarket);
router.post('/admin/alerts', r.review);
router.post('/admin/arm', r.arm);
router.get('/admin/revenue', v.report);
router.post('/admin/interest', v.interest);
router.post('/admin/data-clients', v.createClient);
router.post('/admin/data-clients/:id/revoke', v.revokeClient);

module.exports = router;
