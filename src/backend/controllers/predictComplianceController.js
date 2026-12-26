'use strict';
/** Regulated flow on simulated money: identity, funds, approvals, surveillance and records. */
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const rules = require('../services/predict/regulated');
const store = require('../services/predict/store');
const { encrypt } = require('../services/encryptionService');
const { handle: base, stop, audit, summary } = require('./predictController');

/** These routes exist only in test mode. */
const handle = (fn, opts) => base((req, ctx) => (store.test() ? fn(req, ctx) : stop('Available in test mode only')), opts);
const customer = (fn) => handle((req, ctx) => (ctx.admin ? stop('Administrators cannot hold customer accounts') : fn(req, ctx)));
const admin = (fn) => handle(fn, { adminOnly: true });

/** Changes this customer's account under the lock. */
const mine = (ctx, fn) => store.locked(async (db) => {
  const account = await store.account(db, ctx.user.id);
  const out = await fn(db, account);
  await store.saveAccount(db, account, ctx.user.id);
  return out;
});
async function cancelAllOrders(db, uid) {
  for (const m of await store.openMarkets(db)) if (m.orders.some((o) => o.uid === uid)) {
    m.orders = m.orders.filter((o) => o.uid !== uid);
    await store.saveMarket(db, m, uid);
  }
}

exports.verify = customer(async (req, ctx) => {
  const r = rules.screenIdentity(req.body || {}, config.predict.allowedStates, Date.now());
  await mine(ctx, async (db, a) => {
    if (a.kyc?.status === 'approved') stop('Your identity is already verified');
    if (a.kyc?.status === 'pending') stop('Your details are waiting for review');
    // Identity details are stored encrypted. A real vendor would hold documents and ID numbers.
    a.kyc = { status: r.status, reason: r.reason, state: r.identity.state, email: ctx.user.email, data: encrypt(JSON.stringify(r.identity)), at: new Date().toISOString() };
    await store.record(db, 'identity', { uid: ctx.user.id, status: r.status, reason: r.reason, state: r.identity.state });
  });
  await audit(req, 'identity', { status: r.status });
  return { status: r.status, reason: r.reason };
});

exports.accept = customer(async (req, ctx) => {
  if (req.body?.version !== undefined && req.body.version !== rules.DISCLOSURE_VERSION) stop('The disclosures changed. Reload and read them again.');
  await mine(ctx, async (db, a) => {
    a.accepted = rules.DISCLOSURE_VERSION;
    await store.record(db, 'disclosures-accepted', { uid: ctx.user.id, version: rules.DISCLOSURE_VERSION });
  });
  return { ok: true };
});

exports.deposit = customer(async (req, ctx) => {
  const amount = Number(req.body?.amount);
  await mine(ctx, async (db, a) => {
    const why = rules.blocked(a, config.predict.allowedStates, Date.now());
    if (why) stop(why);
    rules.deposit(a, amount, config.predict.dailyDepositLimit * 100, Date.now());
    const t = await store.totals(db);
    t.deposited += amount;
    await store.saveTotals(db, t, ctx.user.id);
    await store.record(db, 'deposit', { uid: ctx.user.id, amount, provider: 'simulated' });
  });
  await audit(req, 'deposit', { amount });
  return { ok: true };
});

exports.withdraw = customer(async (req, ctx) => {
  const amount = rules.dollars(Number(req.body?.amount));
  await mine(ctx, async (db, a) => {
    if (a.suspended) stop('Your account is under review. Contact support.');
    const markets = await store.openMarkets(db);
    if (amount > require('../services/predict/engine').available(markets, a, ctx.user.id)) stop('That is more than your available balance');
    a.balance -= amount;
    await store.saveWithdrawal(db, { id: uuidv4(), uid: ctx.user.id, email: ctx.user.email, amount, status: 'pending', at: new Date().toISOString() }, ctx.user.id);
    await store.record(db, 'withdrawal-requested', { uid: ctx.user.id, amount });
  });
  await audit(req, 'withdrawal', { amount });
  return { ok: true };
});

/** A customer may lower their own limit or shut themselves out. Neither can be loosened early. */
exports.protect = customer(async (req, ctx) => {
  const limit = req.body?.ownLimit === undefined ? undefined : rules.dollars(Number(req.body.ownLimit));
  const days = req.body?.excludeDays === undefined ? undefined : Number(req.body.excludeDays);
  if (days !== undefined && ![1, 7, 30, 180, 365].includes(days)) stop('Choose 1, 7, 30, 180 or 365 days');
  await mine(ctx, async (db, a) => {
    if (limit !== undefined) {
      if (a.ownLimit !== undefined && limit > a.ownLimit) stop('A limit can only be lowered here. Contact support to raise it.');
      a.ownLimit = limit;
    }
    if (days !== undefined) {
      const until = new Date(Date.now() + days * 864e5).toISOString();
      if (!a.excludedUntil || until > a.excludedUntil) a.excludedUntil = until;
      await cancelAllOrders(db, ctx.user.id);
    }
    await store.record(db, 'customer-protection', { uid: ctx.user.id, ownLimit: a.ownLimit ?? null, excludedUntil: a.excludedUntil || null });
  });
  return { ok: true };
});

exports.overview = admin(async (req, ctx) => {
  const db = store.db;
  const [accounts, markets, withdrawals, totals, proposed, records, reviews] = await Promise.all([
    store.accounts(db), store.allMarkets(db), store.withdrawals(db), store.totals(db), store.proposed(db), store.records(db), store.reviews(db),
  ]);
  return {
    me: ctx.user.id,
    identity: accounts.filter((a) => a.kyc?.status === 'pending').map((a) => ({ uid: a.uid, email: a.kyc.email, state: a.kyc.state })),
    withdrawals: withdrawals.filter((w) => w.status === 'pending'),
    markets: proposed.map((m) => ({ id: m.id, title: m.title, rules: m.rules, source: m.source, closesAt: m.closesAt, mine: m.createdBy === ctx.user.id })),
    settlements: markets.filter((m) => m.status === 'open' && m.proposal).map((m) => ({ id: m.id, title: m.title, outcome: m.proposal.outcome, evidence: m.proposal.evidence, mine: m.proposal.by === ctx.user.id })),
    live: markets.filter((m) => m.status === 'open').map((m) => ({ id: m.id, title: m.title, halted: m.halted === true })),
    alerts: rules.surveil(records, markets).slice(0, 100).map((a) => ({ ...a, review: reviews[a.id] || null })),
    reconciliation: rules.reconcile({ totals, accounts, markets, withdrawals }),
    blockers: rules.LAUNCH_BLOCKERS,
  };
});

exports.decideIdentity = admin(async (req, ctx) => {
  const approve = req.body?.approve === true;
  await store.locked(async (db) => {
    const a = await store.account(db, req.params.uid);
    if (a.kyc?.status !== 'pending') stop('Nothing to review for this user');
    Object.assign(a.kyc, { status: approve ? 'approved' : 'rejected', reason: approve ? '' : 'Identity could not be verified', decidedBy: ctx.user.id });
    await store.saveAccount(db, a, ctx.user.id);
    await store.record(db, 'identity-decision', { by: ctx.user.id, uid: a.uid, approve });
  });
  await audit(req, 'identity-decision', { uid: req.params.uid, approve });
  return { ok: true };
});

exports.decideWithdrawal = admin(async (req, ctx) => {
  const approve = req.body?.approve === true;
  await store.locked(async (db) => {
    const w = (await store.withdrawals(db)).find((x) => x.id === req.params.id);
    if (!w || w.status !== 'pending') stop('Already decided');
    w.status = approve ? 'paid' : 'rejected'; w.decidedBy = ctx.user.id;
    if (approve) {
      const t = await store.totals(db);
      t.withdrawn += w.amount;
      await store.saveTotals(db, t, ctx.user.id);
    } else {
      const a = await store.account(db, w.uid);
      a.balance += w.amount;
      await store.saveAccount(db, a, ctx.user.id);
    }
    await store.saveWithdrawal(db, w, ctx.user.id);
    await store.record(db, 'withdrawal-decision', { by: ctx.user.id, uid: w.uid, amount: w.amount, approve });
  });
  await audit(req, 'withdrawal-decision', { id: req.params.id, approve });
  return { ok: true };
});

exports.decideMarket = admin(async (req, ctx) => {
  const approve = req.body?.approve === true;
  await store.locked(async (db) => {
    const m = (await store.proposed(db)).find((x) => x.id === req.params.id);
    if (!m) stop('Already decided');
    if (approve) {
      if (m.createdBy === ctx.user.id) stop('A second administrator must approve this market');
      if (req.body?.attest !== true) stop('Confirm the listing checks first');
      if (Date.parse(m.closesAt) <= Date.now()) stop('The closing time has passed');
      m.status = 'open'; m.approvedBy = ctx.user.id;
      await store.saveMarket(db, m, ctx.user.id);
    }
    await store.retire(db, m.id, 'proposed');
    await store.record(db, 'market-decision', { by: ctx.user.id, market: m.id, approve });
  });
  await audit(req, 'market-decision', { id: req.params.id, approve });
  return { ok: true };
});

/** Emergency authority over one market: stops new orders; cancelling still works. */
exports.haltMarket = admin(async (req, ctx) => {
  const halted = req.body?.halted === true;
  await store.locked(async (db) => {
    const m = (await store.openMarkets(db)).find((x) => x.id === req.params.id);
    if (!m) stop('Market not found');
    m.halted = halted;
    await store.saveMarket(db, m, ctx.user.id);
    await store.record(db, halted ? 'market-halt' : 'market-resume', { by: ctx.user.id, market: m.id });
  });
  await audit(req, 'market-halt', { id: req.params.id, halted });
  return { ok: true };
});

exports.review = admin(async (req, ctx) => {
  const id = String(req.body?.id || ''), note = String(req.body?.note || '').trim();
  if (!id || id.length > 300 || note.length < 5 || note.length > 1000) stop('Write what you checked and decided');
  await store.locked(async (db) => {
    const all = await store.reviews(db);
    all[id] = { note, by: ctx.user.id, at: new Date().toISOString() };
    await store.saveReviews(db, all, ctx.user.id);
    await store.record(db, 'alert-review', { by: ctx.user.id, alert: id, note });
  });
  return { ok: true };
});

exports.records = admin(async (req) => {
  await audit(req, 'records-export', {});
  return { exportedAt: new Date().toISOString(), records: (await store.records(store.db)).sort((a, b) => a.at.localeCompare(b.at)) };
});

/** Daily figures for each market, to publish. No identities. */
exports.daily = base(async () => {
  const date = new Date().toISOString().slice(0, 10);
  const [markets, records] = await Promise.all([store.allMarkets(store.db), store.records(store.db)]);
  const today = records.filter((r) => r.type === 'trade' && r.at.startsWith(date)).sort((a, b) => a.at.localeCompare(b.at));
  return {
    date,
    markets: markets.map((m) => {
      const t = today.filter((r) => r.market === m.id), prices = t.map((r) => r.yesPrice);
      return {
        ...summary(m), volumeToday: t.reduce((s, r) => s + r.qty, 0), high: prices.length ? Math.max(...prices) : null, low: prices.length ? Math.min(...prices) : null,
        openInterest: Object.values(m.positions).reduce((s, p) => s + Math.max(0, p), 0),
      };
    }),
  };
});
