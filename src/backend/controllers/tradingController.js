'use strict';
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const prisma = require('../config/prisma');
const logger = require('../utils/logger');
const auditService = require('../services/auditService');
const { encrypt } = require('../services/encryptionService');
const { client } = require('../services/trading/alpaca');
const access = require('../services/trading/access');
const store = require('../services/trading/store');
const { checkOrder, cleanLimits, CAPS } = require('../services/trading/risk');
const { sma, summary, backtest } = require('../services/trading/indicators');
const { propose } = require('../services/trading/proposer');
const compliance = require('../services/trading/compliance');
const ibkr = require('../services/trading/ibkr/client');

const PROPOSAL_TTL_MS = 10 * 60 * 1000;
const busy = new Set(); // one order submission per user at a time (single instance)

class Stop extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

const audit = (req, action, details) => auditService.log({
  userId: req.user.id, action: 'TRADE_ACTION', resource: `trading:${action}`, outcome: 'success',
  ipAddress: req.ip, userAgent: req.headers['user-agent'], requestId: req.requestId, details,
});

function handle(fn) {
  return async (req, res) => {
    try {
      const out = await fn(req);
      res.json(out ?? { ok: true });
    } catch (err) {
      if (err instanceof Stop) return res.status(err.status).json({ error: err.message, ...err.extra });
      logger.error('Trading error', { path: req.path, userId: req.user?.id, error: err.message });
      res.status(502).json({ error: err.message.startsWith('Broker') || err.message.startsWith('The agent') || err.message.startsWith('Not enough') ? err.message : 'Trading request failed' });
    }
  };
}

const envOf = (req) => ((req.body?.env || req.query.env) === 'live' ? 'live' : 'paper');
const symbolOf = (value) => {
  const s = String(value || '').toUpperCase();
  if (!/^[A-Z]{1,5}$/.test(s)) throw new Stop(400, 'Enter a valid symbol');
  return s;
};

async function context(req) {
  const ctx = await access.load(req.user.id);
  if (!ctx?.visible) throw new Stop(404, 'Not available');
  return ctx;
}
async function trader(req) {
  const ctx = await context(req);
  if (!ctx.allowed) throw new Stop(403, 'Your account is not approved for trading');
  const env = envOf(req);
  if (env === 'live' && !ctx.live) throw new Stop(403, ctx.liveBlockers.join('. '));
  const keys = access.brokerKeys(ctx, env);
  if (!keys) throw new Stop(409, `Connect your ${env} broker keys first`);
  const unread = await compliance.missing(req.user.id, ['automation', 'etf']);
  if (unread.length) throw new Stop(403, `Read and accept first: ${unread.join(', ')}`);
  return { ctx, env, broker: client(keys, env), limits: cleanLimits(ctx.record.limits) };
}
async function admin(req) {
  const ctx = await context(req);
  if (!ctx.admin) throw new Stop(403, 'Administrator only');
  return ctx;
}

const patchRecord = async (id, changes, by) => store.put(access.userKey(id), { ...(await access.record(id)), ...changes }, by);

/** Cancels open orders in both environments for one user. Returns what failed. */
async function cancelEverything(userId) {
  const ctx = await access.load(userId);
  const failed = [];
  for (const env of ['paper', 'live']) {
    const keys = ctx && access.brokerKeys(ctx, env);
    if (keys) await client(keys, env).cancelAll().catch((e) => failed.push(`Alpaca ${env}: ${e.message}`));
    const creds = ctx && access.ibkrCreds(ctx, env);
    if (creds) await ibkr.client(creds, env).cancelAll(userId).catch((e) => failed.push(`IBKR ${env}: ${e.message}`));
  }
  return failed;
}

const status = handle(async (req) => {
  const ctx = await access.load(req.user.id);
  if (!ctx?.visible) return { visible: false };
  return {
    visible: true, admin: ctx.admin, allowed: ctx.allowed, halted: ctx.halted,
    live: ctx.live, liveBlockers: ctx.liveBlockers, requested: !!ctx.record.requestedAt,
    connected: { paper: !!access.brokerKeys(ctx, 'paper'), live: !!access.brokerKeys(ctx, 'live') },
    limits: cleanLimits(ctx.record.limits), caps: CAPS,
    agent: ctx.admin || config.trading.customerAgentProposals,
    ibkr: ctx.ibkr, jurisdictions: config.trading.jurisdictions,
    settings: ctx.admin ? {
      ...ctx.settings, customersServerOn: config.trading.customersEnabled && !!config.trading.complianceApprovedBy, liveServerOn: config.trading.liveEnabled,
      ibkrServerOn: config.ibkr.enabled, futuresServerOn: config.ibkr.futures, indexOptionsServerOn: config.ibkr.indexOptions,
    } : undefined,
  };
});

const requestAccess = handle(async (req) => {
  const ctx = await context(req);
  const note = String(req.body.note || '').trim().slice(0, 1000);
  if (req.body.attest !== true || note.length < 10) throw new Stop(400, 'Describe how you meet the requirements and tick the confirmation');
  const jurisdiction = String(req.body.jurisdiction || '').trim().toUpperCase();
  if (!config.trading.jurisdictions.includes(jurisdiction)) throw new Stop(400, 'This service is not offered in that location');
  await patchRecord(req.user.id, { requestedAt: new Date().toISOString(), note, jurisdiction, email: ctx.user.email, provider: ctx.user.provider }, req.user.id);
  await audit(req, 'access-request', { note, jurisdiction });
});

const connect = handle(async (req) => {
  const ctx = await context(req);
  if (!ctx.allowed || ctx.admin) throw new Stop(403, ctx.admin ? 'Administrator keys come from the server environment' : 'Your account is not approved for trading');
  const env = envOf(req);
  if (env === 'live' && !ctx.record.liveApproved) throw new Stop(403, 'Your account is not approved for live trading');
  const id = String(req.body.keyId || '').trim();
  const secret = String(req.body.secretKey || '').trim();
  if (!id || !secret || id.length > 100 || secret.length > 200) throw new Stop(400, 'Enter both keys');
  await client({ id, secret }, env).account(); // rejects bad keys before saving
  await patchRecord(req.user.id, { keys: { ...ctx.record.keys, [env]: encrypt(JSON.stringify({ id, secret })) } }, req.user.id);
  await audit(req, 'connect', { env });
});

// Always available, so people can remove their keys after access is withdrawn.
const disconnect = handle(async (req) => {
  const failed = await cancelEverything(req.user.id);
  await patchRecord(req.user.id, { keys: {}, ibkr: {}, ibkrPending: null }, req.user.id);
  await audit(req, 'disconnect', { failed });
  return { ok: true, failed };
});

const setLimits = handle(async (req) => {
  const { ctx } = await trader(req);
  const limits = cleanLimits(req.body);
  await patchRecord(req.user.id, { limits }, req.user.id);
  await audit(req, 'limits', { from: cleanLimits(ctx.record.limits), to: limits });
  return { limits };
});

const portfolio = handle(async (req) => {
  const { broker } = await trader(req);
  const [account, positions, orders, clock] = await Promise.all([broker.account(), broker.positions(), broker.recent(), broker.clock()]);
  return {
    marketOpen: clock.is_open,
    equity: account.equity, lastEquity: account.last_equity, buyingPower: account.buying_power,
    positions: positions.map((p) => ({ symbol: p.symbol, qty: p.qty, value: p.market_value, pl: p.unrealized_pl })),
    orders: orders.map((o) => ({ symbol: o.symbol, side: o.side, qty: o.qty, limit: o.limit_price, status: o.status, at: o.created_at })),
  };
});

const market = handle(async (req) => {
  const { broker } = await trader(req);
  const symbol = symbolOf(req.query.symbol);
  const [bars, trade] = await Promise.all([broker.bars(symbol, 300), broker.latest(symbol)]);
  if (!bars.length) throw new Stop(404, `No price history for ${symbol}`);
  const closes = bars.map((b) => b.c);
  return { symbol, price: trade.p, time: trade.t, feed: 'IEX', indicators: summary(bars), dates: bars.map((b) => b.t.slice(0, 10)), closes, sma20: sma(closes, 20), sma50: sma(closes, 50) };
});

const runBacktest = handle(async (req) => {
  const { broker } = await trader(req);
  const fast = Math.min(100, Math.max(2, parseInt(req.query.fast, 10) || 20));
  const slow = Math.min(250, Math.max(fast + 1, parseInt(req.query.slow, 10) || 50));
  return backtest(await broker.bars(symbolOf(req.query.symbol), 1100), fast, slow);
});

async function ordersToday(userId, env) {
  const day = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York' });
  const rows = await store.list(`trading:order:${userId}:`);
  return rows.filter((o) => o.env === env && ['submitting', 'submitted', 'unknown', 'needs_confirmation'].includes(o.status) && day(o.decidedAt) === day(Date.now())).length;
}

async function riskFailures({ broker, limits, env }, userId, order) {
  const [account, positions, openOrders, trade, clock, count] = await Promise.all([
    broker.account(), broker.positions(), broker.openOrders(), broker.latest(order.symbol), broker.clock(), ordersToday(userId, env),
  ]);
  return checkOrder({ order, limits, account, positions, openOrders, trade, clock, ordersToday: count });
}

async function saveProposal(req, t, order, source, rationale) {
  const failures = await riskFailures(t, req.user.id, order);
  const id = uuidv4();
  const proposal = { id, env: t.env, ...order, source, rationale, status: failures.length ? 'blocked' : 'proposed', failures, createdAt: new Date().toISOString() };
  await store.put(`trading:order:${req.user.id}:${id}`, proposal, req.user.id);
  await audit(req, 'proposal', proposal);
  return { proposal };
}

const createProposal = handle(async (req) => {
  const t = await trader(req);
  if (t.ctx.halted) throw new Stop(423, 'Trading is halted');
  const symbol = symbolOf(req.body.symbol);
  if (!t.limits.symbols.includes(symbol)) throw new Stop(400, `${symbol} is not on your allowed list`);
  if (req.body.source === 'agent') {
    if (!t.ctx.admin && !config.trading.customerAgentProposals) throw new Stop(403, 'Agent proposals are not offered to customer accounts');
    const [bars, trade, positions] = await Promise.all([t.broker.bars(symbol, 150), t.broker.latest(symbol), t.broker.positions()]);
    const held = Number(positions.find((p) => p.symbol === symbol)?.qty || 0);
    const idea = await propose({ symbol, indicators: summary(bars), price: trade.p, position: held, limits: t.limits });
    if (idea.action === 'hold') return { hold: idea.rationale || 'No trade suggested' };
    return saveProposal(req, t, { symbol, side: idea.action, qty: idea.qty, limitPrice: idea.limitPrice }, 'agent', idea.rationale);
  }
  return saveProposal(req, t, { symbol, side: String(req.body.side), qty: Number(req.body.qty), limitPrice: Number(req.body.limitPrice) }, 'manual', '');
});

const approve = handle(async (req) => {
  const id = String(req.params.id);
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Stop(400, 'Unknown proposal');
  const key = `trading:order:${req.user.id}:${id}`;
  const proposal = await store.get(key, null);
  if (!proposal) throw new Stop(404, 'Unknown proposal');
  if (proposal.broker === 'ibkr') throw new Stop(400, 'This is an Interactive Brokers order');
  req.body.env = proposal.env; // the environment is fixed when proposed
  const t = await trader(req);
  if (t.ctx.halted) throw new Stop(423, 'Trading is halted');
  if (proposal.env === 'live' && req.body.confirm !== 'LIVE') throw new Stop(400, 'Type LIVE to confirm a real-money order');
  if (proposal.status !== 'proposed') throw new Stop(409, `This proposal is ${proposal.status}`);
  if (Date.now() - Date.parse(proposal.createdAt) > PROPOSAL_TTL_MS) throw new Stop(409, 'This proposal expired. Create a new one.');
  if (busy.has(req.user.id)) throw new Stop(409, 'Another order is being submitted');
  busy.add(req.user.id);
  try {
    const failures = await riskFailures(t, req.user.id, proposal);
    if (failures.length) throw new Stop(422, failures.join('. '), { failures });
    const sending = { ...proposal, status: 'submitting', decidedAt: new Date().toISOString() };
    if (!await store.swap(key, proposal, sending, req.user.id)) throw new Stop(409, 'This proposal was already handled');
    // Re-read the switches at the last moment in case someone just halted trading.
    const latest = await access.load(req.user.id);
    if (!latest.allowed || latest.halted || (proposal.env === 'live' && !latest.live)) {
      await store.put(key, { ...sending, status: 'cancelled' }, req.user.id);
      throw new Stop(423, 'Trading was switched off');
    }
    let result;
    try {
      result = await t.broker.submit({ symbol: proposal.symbol, side: proposal.side, qty: String(proposal.qty), type: 'limit', limit_price: String(proposal.limitPrice), time_in_force: 'day', client_order_id: id });
    } catch (err) {
      // A timeout does not mean the order failed, so ask the broker.
      result = await t.broker.byClientId(id).catch(() => null);
      if (!result) {
        const state = err.status >= 400 && err.status < 500 ? 'rejected' : 'unknown';
        await store.put(key, { ...sending, status: state, error: err.message }, req.user.id);
        await audit(req, 'order-failed', { id, state, error: err.message });
        throw new Stop(502, state === 'unknown' ? 'The broker did not confirm the order. Check your broker account before trying again.' : err.message);
      }
    }
    await store.put(key, { ...sending, status: 'submitted', brokerId: result.id }, req.user.id);
    if (proposal.env === 'paper' && !t.ctx.record.firstPaperOrderAt) await patchRecord(req.user.id, { firstPaperOrderAt: new Date().toISOString() }, req.user.id);
    await audit(req, 'order-submitted', { id, env: proposal.env, symbol: proposal.symbol, side: proposal.side, qty: proposal.qty, limitPrice: proposal.limitPrice, brokerId: result.id });
    return { ok: true, brokerStatus: result.status };
  } finally {
    busy.delete(req.user.id);
  }
});

/** Kill switch. Available even if the person has since lost access. */
const halt = handle(async (req) => {
  const on = req.body.halted !== false;
  if (!on && !(await context(req)).allowed) throw new Stop(403, 'Your account is not approved for trading');
  await patchRecord(req.user.id, { halted: on }, req.user.id);
  const failed = on ? await cancelEverything(req.user.id) : [];
  await audit(req, on ? 'halt' : 'resume', { failed });
  return { halted: on, failed };
});

const adminUsers = handle(async (req) => {
  await admin(req);
  const rows = await store.list('trading:user:');
  return {
    users: rows.filter((r) => r.requestedAt).map((r) => ({
      id: r.key.slice('trading:user:'.length), email: r.email, provider: r.provider, note: r.note,
      approved: !!r.approved, liveApproved: !!r.liveApproved, jurisdiction: r.jurisdiction, expiresAt: r.expiresAt, products: r.products || {},
    })),
  };
});

const adminSettings = handle(async (req) => {
  await admin(req);
  const before = await access.settings();
  const next = { ...before };
  for (const k of ['customersOn', 'liveOn', 'halted', 'ibkrOn', 'futuresOn', 'indexOptionsOn']) if (typeof req.body[k] === 'boolean') next[k] = req.body[k];
  await store.put(access.SETTINGS, next, req.user.id);
  // Switching something off also cancels the open orders it covers.
  const failed = [];
  if ((before.customersOn && !next.customersOn) || ['liveOn', 'ibkrOn', 'futuresOn', 'indexOptionsOn'].some((k) => before[k] && !next[k]) || (!before.halted && next.halted)) {
    for (const r of await store.list('trading:user:', 1000)) failed.push(...await cancelEverything(r.key.slice('trading:user:'.length)));
    if (next.halted) failed.push(...await cancelEverything(req.user.id));
  }
  await audit(req, 'admin-settings', { before, next, failed });
  return { settings: next, failed };
});

const adminApprove = handle(async (req) => {
  await admin(req);
  const id = String(req.body.userId || '');
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) throw new Stop(404, 'Unknown user');
  const approved = req.body.approved === true;
  const liveApproved = approved && req.body.liveApproved === true;
  const products = {};
  for (const p of ['etf', 'future', 'index_option']) products[p] = approved && req.body.products?.[p] === true;
  const before = await access.record(id);
  if (approved && !config.trading.jurisdictions.includes(before.jurisdiction)) throw new Stop(409, 'This customer is in a location you do not serve');
  // The yearly review date moves only when approval is newly granted or the admin asks to renew.
  const current = before.approved && Date.parse(before.expiresAt) > Date.now() && req.body.renew !== true;
  const expiresAt = approved ? (current ? before.expiresAt : new Date(Date.now() + 365 * 864e5).toISOString()) : null;
  let failed = [];
  const narrowed = Object.keys(products).some((p) => before.products?.[p] && !products[p]) || (before.liveApproved && !liveApproved);
  if (!approved || narrowed) failed = await cancelEverything(id); // while access still resolves their keys
  await patchRecord(id, { approved, liveApproved, products, expiresAt, reviewedBy: req.user.id, reviewedAt: new Date().toISOString() }, req.user.id);
  await audit(req, 'admin-approve', { target: id, approved, liveApproved, products, expiresAt, failed });
  return { approved, liveApproved, failed };
});

/** For examinations and record keeping: decisions, orders and acknowledgements, without broker keys. */
const adminRecords = handle(async (req) => {
  await admin(req);
  const all = (prefix) => store.list(prefix, 10000);
  const users = (await all('trading:user:')).map(({ keys, ibkr: _tokens, ibkrPending, ...rest }) => rest);
  await audit(req, 'records-export', {});
  return { exportedAt: new Date().toISOString(), complianceApprovedBy: config.trading.complianceApprovedBy, settings: await access.settings(), users, orders: await all('trading:order:'), acknowledgements: await all('trading:ack:') };
});

const disclosures = handle(async (req) => { await context(req); return { documents: await compliance.list(req.user.id) }; });
const acceptDisclosure = handle(async (req) => {
  await context(req);
  const ok = req.body.accept === true && await compliance.accept(req.user.id, String(req.body.id), String(req.body.version), { ip: req.ip, userAgent: req.headers['user-agent'] });
  if (!ok) throw new Stop(400, 'Reload the page and read the current version');
  await audit(req, 'disclosure-accepted', { id: req.body.id, version: req.body.version });
});

module.exports = { Stop, handle, audit, context, patchRecord, ordersToday, envOf, adminRecords, disclosures, acceptDisclosure, status, requestAccess, connect, disconnect, setLimits, portfolio, market, runBacktest, createProposal, approve, halt, adminUsers, adminSettings, adminApprove };
