'use strict';
/** Interactive Brokers: ETFs, index futures and index options. Every order is entered and approved by a person. */
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const access = require('../services/trading/access');
const store = require('../services/trading/store');
const compliance = require('../services/trading/compliance');
const oauth = require('../services/trading/ibkr/oauth');
const { client } = require('../services/trading/ibkr/client');
const rules = require('../services/trading/instruments');
const logger = require('../utils/logger');
const { Stop, handle, audit, context, patchRecord, ordersToday, envOf } = require('./tradingController');

const TTL_MS = 10 * 60 * 1000;
const busy = new Set();

async function member(req) {
  const ctx = await context(req);
  if (!ctx.allowed) throw new Stop(403, 'Your account is not approved for trading');
  if (!ctx.ibkr) throw new Stop(403, 'Interactive Brokers is switched off');
  return ctx;
}

async function session(req, product, env = envOf(req)) {
  const ctx = await member(req);
  if (!rules.PRODUCTS.includes(product) || !ctx.products[product]) throw new Stop(403, 'That product is not switched on for your account');
  if (env === 'live') {
    const blockers = ctx.blockersSince(ctx.record.firstPaper?.[product]);
    if (blockers.length) throw new Stop(403, blockers.join('. '));
  }
  const creds = access.ibkrCreds(ctx, env);
  if (!creds) throw new Stop(409, `Connect your IBKR ${env} account first`);
  const unread = await compliance.missing(req.user.id, ['automation', product]);
  if (unread.length) throw new Stop(403, `Read and accept first: ${unread.join(', ')}`);
  return { ctx, env, broker: client(creds, env), limits: rules.cleanLimits(ctx.record.ibkrLimits) };
}

const status = handle(async (req) => {
  const ctx = await context(req);
  if (!ctx.ibkr || !ctx.allowed) return { enabled: false };
  return {
    enabled: true, admin: ctx.admin, products: ctx.products,
    connected: { paper: !!access.ibkrCreds(ctx, 'paper'), live: !!access.ibkrCreds(ctx, 'live') },
    liveBlockers: Object.fromEntries(rules.PRODUCTS.map((p) => [p, ctx.blockersSince(ctx.record.firstPaper?.[p])])),
    limits: rules.cleanLimits(ctx.record.ibkrLimits),
  };
});

const connectStart = handle(async (req) => {
  const ctx = await member(req);
  if (ctx.admin) throw new Stop(403, 'Administrator tokens come from the server environment');
  const env = envOf(req);
  if (env === 'live' && !ctx.record.liveApproved) throw new Stop(403, 'Your account is not approved for live trading');
  const token = await oauth.requestToken();
  await patchRecord(req.user.id, { ibkrPending: { token, env, at: Date.now() } }, req.user.id);
  return { url: oauth.authorizeUrl(token) };
});

/** IBKR sends the browser back here. The token must match the one this user started with. */
async function callback(req, res) {
  let result = 'failed';
  try {
    const ctx = await member(req);
    const p = ctx.record.ibkrPending;
    if (p && p.token === req.query.oauth_token && Date.now() - p.at < TTL_MS && req.query.oauth_verifier) {
      await patchRecord(req.user.id, { ibkrPending: null }, req.user.id);
      const creds = await oauth.accessToken(p.token, String(req.query.oauth_verifier));
      const broker = client(creds, p.env);
      broker.forget();
      await broker.accountId(); // the account must match paper or live
      const { encrypt } = require('../services/encryptionService');
      await patchRecord(req.user.id, { ibkr: { ...ctx.record.ibkr, [p.env]: encrypt(JSON.stringify(creds)) } }, req.user.id);
      await audit(req, 'ibkr-connect', { env: p.env });
      result = 'connected';
    }
  } catch (err) {
    logger.error('IBKR connect failed', { userId: req.user.id, error: err.message });
  }
  res.redirect(`/app?ibkr=${result}`);
}

const setLimits = handle(async (req) => {
  const ctx = await member(req);
  const limits = rules.cleanLimits(req.body);
  await patchRecord(req.user.id, { ibkrLimits: limits }, req.user.id);
  await audit(req, 'ibkr-limits', { from: rules.cleanLimits(ctx.record.ibkrLimits), to: limits });
  return { limits };
});

const daysUntil = (yyyymmdd) => {
  const s = String(yyyymmdd);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  return Math.round((Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`) - Date.parse(today)) / 864e5);
};
const view = (conid, root, label, multiplier, expiry) => ({ conid: Number(conid), root, label, multiplier, expiry: expiry ? String(expiry) : null, daysToExpiry: expiry ? daysUntil(expiry) : null });

async function underlying(broker, root, secType) {
  const hit = (await broker.search(root, secType)).find((r) => r.symbol === root);
  if (!hit) throw new Stop(404, `${root} was not found at the broker`);
  return hit;
}

/** Contracts are always looked up on the server, so the page cannot supply its own multiplier or expiry. */
async function contracts(broker, product, q) {
  const root = String(q.root || '').toUpperCase();
  if (product === 'etf' && rules.ETFS.includes(root)) {
    return { contracts: [view((await underlying(broker, root, 'STK')).conid, root, root, 1, null)] };
  }
  if (product === 'future' && Object.prototype.hasOwnProperty.call(rules.FUTURES, root)) {
    const rows = (await broker.futures(root)).filter((f) => daysUntil(f.expirationDate) > 0).sort((a, b) => a.expirationDate - b.expirationDate).slice(0, 4);
    return { contracts: rows.map((f) => view(f.conid, root, `${root} ${f.expirationDate}`, rules.FUTURES[root], f.expirationDate)) };
  }
  if (product === 'index_option' && rules.INDEXES.includes(root)) {
    const index = await underlying(broker, root, 'IND');
    const months = String((index.sections || []).find((s) => s.secType === 'OPT')?.months || '').split(';').filter(Boolean).slice(0, 12);
    const month = String(q.month || '');
    if (!months.includes(month)) return { months };
    const right = q.right === 'P' ? 'P' : 'C';
    const strike = Number(q.strike);
    if (!(strike > 0)) {
      const s = await broker.strikes(index.conid, month);
      return { months, strikes: (right === 'P' ? s.put : s.call) || [] };
    }
    const rows = await broker.optionInfo(index.conid, month, strike, right);
    return { months, contracts: (rows || []).map((o) => view(o.conid, root, `${root} ${o.maturityDate} ${o.strike} ${o.right === 'P' ? 'Put' : 'Call'}`, Number(o.multiplier) || 100, o.maturityDate)) };
  }
  throw new Stop(400, 'Choose a supported symbol');
}

const findContracts = handle(async (req) => {
  const product = String(req.query.product);
  const { broker } = await session(req, product);
  return contracts(broker, product, req.query);
});

const portfolio = handle(async (req) => {
  const ctx = await member(req);
  const product = rules.PRODUCTS.find((p) => ctx.products[p]);
  const { broker } = await session(req, product);
  const [account, positions, orders] = await Promise.all([broker.account(), broker.positions(), broker.orders()]);
  return { account, positions, orders: orders.slice(0, 25) };
});

async function evaluate(s, userId, p) {
  const list = (await contracts(s.broker, p.product, p)).contracts || [];
  const contract = list.find((c) => c.conid === p.conid);
  if (!contract) throw new Stop(400, 'Choose a contract from the list');
  const account = await s.broker.account();
  const order = { ...p, account: account.id, operator: userId };
  const [quote, positions, openOrders, count, preview] = await Promise.all([
    s.broker.quote(p.conid), s.broker.positions(), s.broker.orders(), ordersToday(userId, p.env),
    s.broker.preview(order).then((w) => ({ marginAfter: Number(String(w?.initial?.after ?? '').replace(/[^\d.-]/g, '') || NaN), margin: w?.initial?.change, commission: w?.amount?.commission, warning: w?.warn || null, error: w?.error || null })),
  ]);
  const failures = rules.check({ product: p.product, order, contract, quote, account, positions, openOrders, preview, ordersToday: count, limits: s.limits });
  return { contract, quote, preview, failures, order };
}

const createProposal = handle(async (req) => {
  const product = String(req.body.product);
  const s = await session(req, product);
  if (s.ctx.halted) throw new Stop(423, 'Trading is halted');
  const b = req.body;
  const p = {
    broker: 'ibkr', env: s.env, product, id: uuidv4(), root: String(b.root || '').toUpperCase(), conid: Number(b.conid),
    month: String(b.month || ''), right: b.right === 'P' ? 'P' : 'C', strike: Number(b.strike) || 0,
    side: String(b.side), qty: Number(b.qty), limitPrice: Number(b.limitPrice),
  };
  const e = await evaluate(s, req.user.id, p);
  const proposal = {
    ...p, label: e.contract.label, multiplier: e.contract.multiplier, quote: e.quote, preview: e.preview,
    status: e.failures.length ? 'blocked' : 'proposed', failures: e.failures, createdAt: new Date().toISOString(),
  };
  await store.put(`trading:order:${req.user.id}:${p.id}`, proposal, req.user.id);
  await audit(req, 'proposal', proposal);
  return { proposal };
});

async function load(req, expected) {
  const id = String(req.params.id);
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Stop(400, 'Unknown proposal');
  const key = `trading:order:${req.user.id}:${id}`;
  const proposal = await store.get(key, null);
  if (!proposal || proposal.broker !== 'ibkr') throw new Stop(404, 'Unknown proposal');
  if (proposal.status !== expected) throw new Stop(409, `This proposal is ${proposal.status}`);
  return { key, proposal };
}
const stillOn = async (userId, p) => {
  const ctx = await access.load(userId);
  return ctx.products[p.product] && !ctx.halted && (p.env !== 'live' || !ctx.blockersSince(ctx.record.firstPaper?.[p.product]).length);
};

/** Records what the broker said: accepted, rejected, or a warning the person must answer. */
async function settle(req, key, state, answer) {
  const first = Array.isArray(answer) ? answer[0] : answer;
  if (first?.order_id) {
    await store.put(key, { ...state, status: 'submitted', brokerId: first.order_id, reply: null }, req.user.id);
    if (state.env === 'paper') {
      const r = await access.record(req.user.id);
      if (!r.firstPaper?.[state.product]) await patchRecord(req.user.id, { firstPaper: { ...r.firstPaper, [state.product]: new Date().toISOString() } }, req.user.id);
    }
    await audit(req, 'order-submitted', { id: state.id, env: state.env, label: state.label, side: state.side, qty: state.qty, limitPrice: state.limitPrice, brokerId: first.order_id });
    return { ok: true, brokerStatus: first.order_status };
  }
  if (first?.id && first?.message) {
    const reply = { id: first.id, message: [].concat(first.message).map(String) };
    await store.put(key, { ...state, status: 'needs_confirmation', reply }, req.user.id);
    await audit(req, 'broker-warning', { id: state.id, message: reply.message });
    return { ok: false, warning: reply.message };
  }
  await store.put(key, { ...state, status: 'rejected', error: first?.error || 'Rejected' }, req.user.id);
  await audit(req, 'order-failed', { id: state.id, error: first?.error });
  throw new Stop(422, `Broker rejected the order: ${first?.error || 'no reason given'}`);
}

async function transmit(req, key, state, send) {
  let answer;
  try {
    answer = await send();
  } catch (err) {
    // A timeout does not mean the order failed, so look for it before saying anything.
    const found = await client(access.ibkrCreds(await access.load(req.user.id), state.env), state.env).orders()
      .then((rows) => rows.find((o) => o.ref === state.id)).catch(() => null);
    if (!found) {
      const status = err.status >= 400 && err.status < 500 ? 'rejected' : 'unknown';
      await store.put(key, { ...state, status, error: err.message }, req.user.id);
      await audit(req, 'order-failed', { id: state.id, status, error: err.message });
      throw new Stop(502, status === 'unknown' ? 'The broker did not confirm the order. Check your broker account before trying again.' : err.message);
    }
    answer = [{ order_id: found.orderId, order_status: found.status }];
  }
  return settle(req, key, state, answer);
}

const exclusive = async (userId, fn) => {
  if (busy.has(userId)) throw new Stop(409, 'Another order is being submitted');
  busy.add(userId);
  try { return await fn(); } finally { busy.delete(userId); }
};

const approve = handle(async (req) => {
  const { key, proposal } = await load(req, 'proposed');
  const s = await session(req, proposal.product, proposal.env);
  if (s.ctx.halted) throw new Stop(423, 'Trading is halted');
  if (proposal.env === 'live' && req.body.confirm !== 'LIVE') throw new Stop(400, 'Type LIVE to confirm a real-money order');
  if (Date.now() - Date.parse(proposal.createdAt) > TTL_MS) throw new Stop(409, 'This proposal expired. Create a new one.');
  return exclusive(req.user.id, async () => {
    const e = await evaluate(s, req.user.id, proposal);
    if (e.failures.length) throw new Stop(422, e.failures.join('. '), { failures: e.failures });
    const sending = { ...proposal, status: 'submitting', decidedAt: new Date().toISOString(), approvedBy: req.user.id };
    if (!await store.swap(key, proposal, sending, req.user.id)) throw new Stop(409, 'This proposal was already handled');
    if (!await stillOn(req.user.id, proposal)) {
      await store.put(key, { ...sending, status: 'cancelled' }, req.user.id);
      throw new Stop(423, 'Trading was switched off');
    }
    return transmit(req, key, sending, () => s.broker.submit(e.order));
  });
});

/** The person reads each broker warning and answers it. Warnings are never accepted automatically. */
const reply = handle(async (req) => {
  const { key, proposal } = await load(req, 'needs_confirmation');
  const s = await session(req, proposal.product, proposal.env);
  const accept = req.body.confirmed === true;
  return exclusive(req.user.id, async () => {
    const expired = Date.now() - Date.parse(proposal.decidedAt) > TTL_MS;
    const sending = { ...proposal, status: accept ? 'submitting' : 'cancelled' };
    if (!await store.swap(key, proposal, sending, req.user.id)) throw new Stop(409, 'This proposal was already handled');
    await audit(req, 'broker-warning-answer', { id: proposal.id, accept, message: proposal.reply.message });
    if (!accept || expired || !await stillOn(req.user.id, proposal)) {
      await s.broker.reply(proposal.reply.id, false).catch(() => {});
      await store.put(key, { ...sending, status: 'cancelled' }, req.user.id);
      if (accept) throw new Stop(409, expired ? 'Too much time passed. Create a new order.' : 'Trading was switched off');
      return { ok: true, cancelled: true };
    }
    return transmit(req, key, sending, () => s.broker.reply(proposal.reply.id, true));
  });
});

module.exports = { status, connectStart, callback, setLimits, findContracts, portfolio, createProposal, approve, reply };
