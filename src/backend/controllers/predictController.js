'use strict';
/** NexGenPredict: practice-credit prediction market. No money can be paid in or taken out. */
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const prisma = require('../config/prisma');
const logger = require('../utils/logger');
const auditService = require('../services/auditService');
const engine = require('../services/predict/engine');
const store = require('../services/predict/store');
const { isAdmin } = require('../services/trading/access');
const rules = require('../services/predict/regulated');
const live = require('../services/predict/live');
const version = () => (live.live() ? config.predict.live.disclosureVersion : rules.DISCLOSURE_VERSION);

const CATEGORIES = ['Economy', 'Markets', 'Companies', 'Technology', 'Climate', 'Other'];

const audit = (req, action, details) => auditService.log({
  userId: req.user.id, action: 'TRADE_ACTION', resource: `predict:${action}`, outcome: 'success',
  ipAddress: req.ip, userAgent: req.headers['user-agent'], requestId: req.requestId, details,
});
const stop = (message) => { throw new engine.Rejected(message); };
const text = (v, min, max, label) => {
  const s = String(v ?? '').trim();
  if (s.length < min || s.length > max) stop(`${label} must be ${min} to ${max} characters`);
  return s;
};

/** Every route: switched on, signed in, and for admin routes an administrator. */
function handle(fn, { adminOnly = false, open = false } = {}) {
  return async (req, res) => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user.id } });
      if (!user) return res.status(401).json({ error: 'Sign in again' });
      const admin = isAdmin(user);
      // An unrecognised mode switches the market off rather than guessing.
      if (!config.predict.enabled || !['practice', 'test', 'live'].includes(config.predict.mode)) return open ? res.json({ visible: false }) : res.status(403).json({ error: 'NexGenPredict is switched off' });
      if (adminOnly && !admin) return res.status(403).json({ error: 'Administrators only' });
      return res.json(await fn(req, { user, admin }));
    } catch (err) {
      if (err instanceof engine.Rejected) return res.status(400).json({ error: err.message });
      logger.error('NexGenPredict request failed', { error: err.message, requestId: req.requestId });
      return res.status(500).json({ error: 'Something went wrong. Nothing was changed.' });
    }
  };
}

const summary = (m) => {
  const b = engine.book(m);
  // Cheapest price you can buy each side at right now: 100 minus the best order on the other side.
  return {
    id: m.id, title: m.title, category: m.category, closesAt: m.closesAt, volume: m.volume, outcome: m.outcome || null,
    status: m.status === 'settled' ? 'settled' : m.halted ? 'halted' : engine.isOpen(m, Date.now()) ? 'open' : 'closed',
    last: m.last, buyYes: b.no.length ? 100 - b.no[0].price : null, buyNo: b.yes.length ? 100 - b.yes[0].price : null,
  };
};

async function funds(uid) {
  const [account, markets] = await Promise.all([store.account(store.db, uid), store.openMarkets(store.db)]);
  return { account, markets, balance: account.balance, available: engine.available(markets, account, uid), suspended: account.suspended };
}

exports.status = handle(async (req, ctx) => {
  const [f, s] = await Promise.all([funds(ctx.user.id), store.settings()]);
  const regulated = store.regulated();
  const closed = live.live() && !live.open(s);
  return {
    visible: true, mode: config.predict.mode, admin: ctx.admin, halted: s.halted, balance: f.balance, available: f.available, suspended: f.suspended, categories: CATEGORIES, limits: engine.LIMITS, feeBps: config.predict.feeBps,
    ...(regulated && {
      open: !closed,
      blocked: ctx.admin ? null : closed ? 'Real-money trading is not open' : rules.blocked(f.account, config.predict.allowedStates, Date.now(), version()),
      kyc: { status: f.account.kyc?.status || 'none', reason: f.account.kyc?.reason || '' },
      accepted: f.account.accepted === version(), version: version(), disclosures: live.live() ? config.predict.live.disclosures : rules.DISCLOSURES, states: config.predict.allowedStates,
      ownLimit: f.account.ownLimit ?? null, platformLimit: config.predict.dailyDepositLimit * 100, excludedUntil: f.account.excludedUntil || null,
    }),
  };
}, { open: true });

exports.markets = handle(async () => {
  const [open, done] = await Promise.all([store.openMarkets(store.db), store.settledMarkets(store.db)]);
  return { markets: [...open.sort((a, b) => a.closesAt.localeCompare(b.closesAt)), ...done].map(summary) };
});

exports.detail = handle(async (req, ctx) => {
  const m = await store.market(store.db, req.params.id);
  if (!m) stop('Market not found');
  const uid = ctx.user.id;
  const open = engine.isOpen(m, Date.now());
  return {
    ...summary(m), rules: m.rules, source: m.source, evidence: m.evidence || null,
    book: engine.book(open ? m : { ...m, orders: [] }), trades: m.trades.slice(0, 15), halted: m.halted === true, proposal: m.proposal ? { outcome: m.proposal.outcome } : null,
    position: m.positions[uid] || 0,
    // Orders stay visible (and cancellable) while a market is paused.
    orders: m.status === 'open' ? m.orders.filter((o) => o.uid === uid).map((o) => ({ id: o.id, side: o.side, price: engine.unitCost(o.side, o.px), qty: o.qty })) : [],
  };
});

exports.portfolio = handle(async (req, ctx) => {
  const f = await funds(ctx.user.id);
  const uid = ctx.user.id;
  return {
    balance: f.balance, available: f.available, granted: f.account.granted,
    positions: f.markets.filter((m) => m.positions[uid]).map((m) => ({ id: m.id, title: m.title, side: m.positions[uid] > 0 ? 'yes' : 'no', qty: Math.abs(m.positions[uid]), last: m.last })),
    history: f.account.history.slice(0, 50),
  };
});

exports.order = handle(async (req, ctx) => {
  if (ctx.admin) stop('Administrators run the markets, so they cannot trade in them');
  const uid = ctx.user.id;
  const { marketId, side } = req.body || {};
  const price = Number(req.body?.price), qty = Number(req.body?.qty);
  const result = await store.locked(async (db) => {
    const s = await store.settings(db);
    if (s.halted) stop('Trading is paused by the administrator');
    if (live.live() && !live.open(s)) stop('Real-money trading is not open');
    const markets = await store.openMarkets(db);
    const market = markets.find((m) => m.id === marketId);
    if (!market) stop('This market is not open');
    const accounts = {};
    for (const id of new Set([uid, ...market.orders.map((o) => o.uid)])) accounts[id] = await store.account(db, id);
    if (accounts[uid].suspended) stop('Your trading is suspended. Contact support.');
    const why = store.regulated() && rules.blocked(accounts[uid], config.predict.allowedStates, Date.now(), version());
    if (why) stop(why);
    const before = new Map(Object.values(accounts).map((a) => [a.uid, JSON.stringify(a)]));
    const r = engine.placeOrder({ markets, market, accounts, uid, side, price, qty, id: uuidv4(), now: Date.now(), feeBps: config.predict.feeBps });
    await store.saveMarket(db, market, uid);
    for (const a of Object.values(accounts)) if (a.uid === uid || JSON.stringify(a) !== before.get(a.uid)) await store.saveAccount(db, a, uid);
    const { fills, ...out } = r;
    if (out.fee) {
      const t = await store.totals(db);
      t.fees += out.fee;
      await store.saveTotals(db, t, uid);
    }
    await store.record(db, 'order', { uid, market: marketId, orderId: out.id, side, price, qty, filled: out.filled, resting: out.resting, cancelled: out.cancelled, fee: out.fee });
    for (const f of fills) await store.record(db, 'trade', { market: marketId, ...f });
    return out;
  });
  await audit(req, 'order', { marketId, side, price, qty, ...result });
  return result;
});

exports.cancel = handle(async (req, ctx) => {
  const { marketId } = req.body || {};
  await store.locked(async (db) => {
    const market = await store.market(db, marketId);
    if (!market) stop('Market not found');
    engine.cancelOrder(market, ctx.user.id, req.params.id);
    await store.saveMarket(db, market, ctx.user.id);
    await store.record(db, 'cancel', { uid: ctx.user.id, market: marketId, orderId: req.params.id });
  });
  await audit(req, 'cancel', { marketId, orderId: req.params.id });
  return { ok: true };
});

exports.create = handle(async (req, ctx) => {
  const b = req.body || {};
  const closes = Date.parse(b.closesAt);
  if (!Number.isFinite(closes) || closes < Date.now() + 60000) stop('Closing time must be in the future');
  if (!CATEGORIES.includes(b.category)) stop('Choose a category');
  const market = {
    id: uuidv4(), title: text(b.title, 10, 160, 'Question'), category: b.category,
    rules: text(b.rules, 20, 2000, 'Rules'), source: text(b.source, 3, 300, 'Deciding source'),
    closesAt: new Date(closes).toISOString(), createdBy: ctx.user.id, createdAt: new Date().toISOString(),
    status: 'open', orders: [], positions: {}, trades: [], volume: 0, last: null,
  };
  await store.locked(async (db) => {
    if ((await store.openMarkets(db)).length >= 200) stop('Settle some markets before adding more');
    if (store.regulated()) market.status = 'proposed'; // a second administrator must approve it
    await store.saveMarket(db, market, ctx.user.id);
    await store.record(db, 'market-proposed', { by: ctx.user.id, market: market.id, title: market.title, rules: market.rules, source: market.source, closesAt: market.closesAt });
  });
  await audit(req, 'market-created', { id: market.id, title: market.title, rules: market.rules, source: market.source, closesAt: market.closesAt });
  return { id: market.id, needsApproval: market.status === 'proposed' };
}, { adminOnly: true });

exports.settle = handle(async (req, ctx) => {
  const outcome = req.body?.outcome;
  const evidence = text(req.body?.evidence, 10, 1000, 'Evidence');
  const waiting = await store.locked(async (db) => {
    const market = (await store.openMarkets(db)).find((m) => m.id === req.params.id);
    if (!market) stop('Market not found or already settled');
    if (!['yes', 'no', 'void'].includes(outcome)) stop('Outcome must be yes, no or void');
    if (store.regulated()) {
      const p = market.proposal;
      if (!p || p.outcome !== outcome) {
        market.proposal = { outcome, evidence, by: ctx.user.id };
        await store.saveMarket(db, market, ctx.user.id);
        await store.record(db, 'settlement-proposed', { by: ctx.user.id, market: market.id, outcome, evidence });
        return true;
      }
      if (p.by === ctx.user.id) stop('A second administrator must confirm this result');
    }
    const accounts = {};
    for (const id of Object.keys(market.positions)) accounts[id] = await store.account(db, id);
    engine.settle(market, accounts, outcome, Date.now());
    market.evidence = evidence;
    for (const a of Object.values(accounts)) await store.saveAccount(db, a, ctx.user.id);
    await store.saveMarket(db, market, ctx.user.id);
    await store.retire(db, market.id);
    await store.record(db, 'settlement', { by: ctx.user.id, market: market.id, outcome, evidence });
    return false;
  });
  await audit(req, waiting ? 'settlement-proposed' : 'market-settled', { id: req.params.id, outcome, evidence });
  return { ok: true, waiting };
}, { adminOnly: true });

exports.halt = handle(async (req, ctx) => {
  const halted = req.body?.halted === true;
  await store.locked(async (db) => {
    await store.saveSettings(db, { ...(await store.settings(db)), halted }, ctx.user.id);
    await store.record(db, halted ? 'halt' : 'resume', { by: ctx.user.id });
  });
  await audit(req, halted ? 'halt' : 'resume', {});
  return { halted };
}, { adminOnly: true });

exports.suspend = handle(async (req, ctx) => {
  const email = text(req.body?.email, 3, 200, 'Email').toLowerCase();
  const suspended = req.body?.suspended === true;
  const users = await prisma.user.findMany({ where: { email: { equals: email, mode: 'insensitive' } } });
  if (!users.length) stop('No user with that email');
  await store.locked(async (db) => {
    const markets = await store.openMarkets(db);
    for (const u of users) {
      const account = await store.account(db, u.id);
      account.suspended = suspended;
      await store.saveAccount(db, account, ctx.user.id);
      await store.record(db, suspended ? 'suspend' : 'reinstate', { by: ctx.user.id, uid: u.id });
      if (suspended) for (const m of markets.filter((x) => x.orders.some((o) => o.uid === u.id))) {
        m.orders = m.orders.filter((o) => o.uid !== u.id);
        await store.saveMarket(db, m, ctx.user.id);
      }
    }
  });
  await audit(req, suspended ? 'suspend' : 'reinstate', { email });
  return { ok: true };
}, { adminOnly: true });

Object.assign(exports, { handle, stop, audit, summary, version });
