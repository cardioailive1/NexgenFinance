'use strict';
/** How the operator earns: trading fees, interest on held cash, and paid market data. */
const crypto = require('crypto');
const config = require('../config');
const logger = require('../utils/logger');
const store = require('../services/predict/store');
const { handle, stop, audit, summary } = require('./predictController');

const admin = (fn) => handle(fn, { adminOnly: true });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const month = () => new Date().toISOString().slice(0, 7);
const PER_MINUTE = 120;
const recent = new Map(); // calls per key in the current minute (single instance)

exports.report = admin(async () => {
  const [records, totals, clients] = await Promise.all([store.records(store.db), store.totals(store.db), store.apiClients(store.db)]);
  const days = {};
  for (const r of records) if (r.type === 'order' && r.fee) days[r.at.slice(0, 10)] = (days[r.at.slice(0, 10)] || 0) + r.fee;
  const active = clients.filter((c) => c.active);
  return {
    real: config.predict.mode === 'live', feeBps: config.predict.feeBps, fees: totals.fees, interest: totals.interest, keepInterest: config.predict.keepInterest,
    days: Object.entries(days).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 30).map(([date, fees]) => ({ date, fees })),
    dataMonthly: active.reduce((s, c) => s + c.monthlyPrice, 0),
    clients: clients.map((c) => ({ id: c.id, name: c.name, monthlyPrice: c.monthlyPrice, active: c.active, callsThisMonth: c.calls?.[month()] || 0 })),
  };
});

/** Interest the bank or provider paid to the operator. It is never part of customer balances. */
exports.interest = admin(async (req, ctx) => {
  if (!config.predict.keepInterest) stop('Keeping interest is switched off (PREDICT_KEEP_INTEREST)');
  const amount = Number(req.body?.amount), reference = String(req.body?.reference || '').trim();
  if (!Number.isInteger(amount) || amount < 1 || amount > 1e11) stop('Enter the amount received');
  if (reference.length < 5 || reference.length > 200) stop('Enter the bank statement reference');
  await store.locked(async (db) => {
    if ((await store.records(db)).some((r) => r.type === 'interest' && r.reference === reference)) stop('That reference is already recorded');
    const t = await store.totals(db);
    t.interest += amount;
    await store.saveTotals(db, t, ctx.user.id);
    await store.record(db, 'interest', { by: ctx.user.id, amount, reference });
  });
  await audit(req, 'interest', { amount, reference });
  return { ok: true };
});

/** A data key is shown once. Only its fingerprint is stored. Invoicing happens outside the app. */
exports.createClient = admin(async (req, ctx) => {
  const name = String(req.body?.name || '').trim(), monthlyPrice = Number(req.body?.monthlyPrice);
  if (name.length < 2 || name.length > 100) stop('Enter the institution name');
  if (!Number.isInteger(monthlyPrice) || monthlyPrice < 0 || monthlyPrice > 1e9) stop('Enter the monthly price');
  const secret = `nxp_${crypto.randomBytes(24).toString('hex')}`;
  const client = { id: crypto.randomUUID(), hash: sha(secret), name, monthlyPrice, active: true, createdAt: new Date().toISOString(), calls: {} };
  await store.locked(async (db) => {
    await store.saveApiClient(db, client, ctx.user.id);
    await store.record(db, 'data-client', { by: ctx.user.id, client: client.id, name, monthlyPrice });
  });
  await audit(req, 'data-client', { name });
  return { key: secret };
});

exports.revokeClient = admin(async (req, ctx) => {
  await store.locked(async (db) => {
    const c = (await store.apiClients(db)).find((x) => x.id === req.params.id);
    if (!c) stop('Not found');
    c.active = false;
    await store.saveApiClient(db, c, ctx.user.id);
    await store.record(db, 'data-client-revoked', { by: ctx.user.id, client: c.id });
  });
  await audit(req, 'data-client-revoked', { id: req.params.id });
  return { ok: true };
});

/** Market data for paying institutions: prices and volumes only, never who traded. */
const data = (fn) => async (req, res) => {
  try {
    if (!config.predict.enabled || !['practice', 'test', 'live'].includes(config.predict.mode)) return res.status(403).json({ error: 'Not available' });
    const secret = /^Bearer (nxp_[0-9a-f]{48})$/.exec(req.get('Authorization') || '')?.[1];
    const found = secret && await store.apiClient(store.db, sha(secret));
    if (!found?.active) return res.status(401).json({ error: 'Invalid API key' });
    const minute = Math.floor(Date.now() / 60000), use = recent.get(found.id);
    const n = use?.minute === minute ? use.n + 1 : 1;
    recent.set(found.id, { minute, n });
    if (n > PER_MINUTE) return res.status(429).json({ error: `Limit is ${PER_MINUTE} requests a minute` });
    await store.locked(async (db) => {
      const c = await store.apiClient(db, found.hash);
      c.calls = { ...c.calls, [month()]: (c.calls?.[month()] || 0) + 1 };
      await store.saveApiClient(db, c, 'data-api');
    });
    return res.json({ simulated: config.predict.mode !== 'live', ...(await fn(req)) });
  } catch (err) {
    logger.error('Data API request failed', { error: err.message });
    return res.status(500).json({ error: 'Something went wrong' });
  }
};

exports.dataMarkets = data(async () => ({ markets: (await store.allMarkets(store.db)).map(summary) }));

/** Oldest first, up to 1000. Pass ?after=<the last "at" you received> for the next page. */
exports.dataTrades = data(async (req) => {
  const after = String(req.query.after || '');
  const trades = (await store.records(store.db)).filter((r) => r.type === 'trade' && r.at > after).sort((a, b) => a.at.localeCompare(b.at)).slice(0, 1000);
  return { trades: trades.map((t) => ({ at: t.at, market: t.market, yesPrice: t.yesPrice, qty: t.qty, taker: t.takerSide })) };
});
