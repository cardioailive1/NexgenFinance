'use strict';
/** Regulated flow (test and live): identity, funds, approvals, surveillance and records. */
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const rules = require('../services/predict/regulated');
const store = require('../services/predict/store');
const live = require('../services/predict/live');
const logger = require('../utils/logger');
const { encrypt } = require('../services/encryptionService');
const { handle: base, stop, audit, summary, version } = require('./predictController');

/** These routes exist only in test and live mode. */
const handle = (fn, opts) => base((req, ctx) => (store.regulated() ? fn(req, ctx) : stop('Not available in practice mode')), opts);
/** Live mode takes no personal details or money until it is configured and switched on. */
const requireOpen = async (db) => { if (live.live() && !live.open(await store.settings(db))) stop('Real-money trading is not open'); };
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
  const r = rules.screenIdentity(req.body || {}, config.predict.allowedStates, Date.now(), { simulated: !live.live() });
  // Live: our age and state checks only screen out; the provider decides who is approved.
  const external = live.live() && r.status === 'approved';
  if (external) Object.assign(r, { status: 'pending', reason: 'Waiting for the identity check' });
  await mine(ctx, async (db, a) => {
    await requireOpen(db);
    if (a.kyc?.status === 'approved') stop('Your identity is already verified');
    if (a.kyc?.status === 'pending') stop('Your details are waiting for review');
    // Identity details are stored encrypted. A real vendor would hold documents and ID numbers.
    a.kyc = { status: r.status, reason: r.reason, state: r.identity.state, email: ctx.user.email, data: encrypt(JSON.stringify(r.identity)), at: new Date().toISOString() };
    await store.record(db, 'identity', { uid: ctx.user.id, status: r.status, reason: r.reason, state: r.identity.state });
  });
  await audit(req, 'identity', { status: r.status });
  if (!external) return { status: r.status, reason: r.reason };
  try {
    const answer = await live.provider('POST', '/identity', { reference: ctx.user.id, email: ctx.user.email, ...r.identity });
    return { status: r.status, reason: r.reason, url: answer.url || null };
  } catch (err) {
    logger.error('Identity provider call failed', { error: err.message });
    await mine(ctx, async (db, a) => { if (a.kyc?.status === 'pending') a.kyc = undefined; });
    return stop('The identity service is not available. Try again later.');
  }
});

exports.accept = customer(async (req, ctx) => {
  if (req.body?.version !== undefined && req.body.version !== version()) stop('The disclosures changed. Reload and read them again.');
  await mine(ctx, async (db, a) => {
    a.accepted = version();
    await store.record(db, 'disclosures-accepted', { uid: ctx.user.id, version: version() });
  });
  return { ok: true };
});

/** Adds confirmed money to the account and to the funds journal. */
async function credit(db, account, amount, by, detail) {
  const t = await store.totals(db);
  t.deposited += amount;
  await store.saveTotals(db, t, by);
  await store.record(db, 'deposit', { uid: account.uid, amount, ...detail });
}

exports.deposit = customer(async (req, ctx) => {
  const amount = Number(req.body?.amount);
  const platform = config.predict.dailyDepositLimit * 100;
  const pending = await mine(ctx, async (db, a) => {
    await requireOpen(db);
    const why = rules.blocked(a, config.predict.allowedStates, Date.now(), version());
    if (why) stop(why);
    if (!live.live()) {
      rules.deposit(a, amount, platform, Date.now());
      await credit(db, a, amount, ctx.user.id, { provider: 'simulated' });
      return null;
    }
    // Live: count it against the daily limit now; the balance moves only when the provider confirms.
    const balance = a.balance;
    rules.deposit(a, amount, platform, Date.now());
    a.balance = balance;
    const d = { id: uuidv4(), uid: ctx.user.id, amount, status: 'pending', at: new Date().toISOString() };
    await store.saveDeposit(db, d, ctx.user.id);
    await store.record(db, 'deposit-started', { uid: ctx.user.id, amount, deposit: d.id });
    return d;
  });
  await audit(req, 'deposit', { amount });
  if (!pending) return { ok: true };
  try {
    const answer = await live.provider('POST', '/payments', { reference: pending.id, customer: ctx.user.id, amount, currency: 'USD' });
    return { ok: true, pending: true, url: answer.url || null };
  } catch (err) {
    logger.error('Payment provider call failed', { error: err.message, deposit: pending.id });
    return stop('The payment service is not available. Nothing was added; try again later.');
  }
});

exports.withdraw = customer(async (req, ctx) => {
  const amount = rules.dollars(Number(req.body?.amount));
  // Customers can always ask for their money, even when the market is switched off.
  await mine(ctx, async (db, a) => {
    if (live.live() && !live.configured()) stop('Payments are not set up');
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
  let go = null;
  if (live.live()) {
    const s = await store.settings(db);
    let held = null;
    if (live.configured()) try { held = Number((await live.provider('GET', '/balance')).amount); } catch (err) { logger.error('Provider balance failed', { error: err.message }); }
    go = { missing: live.missing(), armed: s.armed === true, proposedByMe: s.armBy === ctx.user.id, proposed: !!s.armBy, providerHolds: Number.isFinite(held) ? held : null };
  }
  return {
    me: ctx.user.id,
    go,
    identity: accounts.filter((a) => a.kyc?.status === 'pending').map((a) => ({ uid: a.uid, email: a.kyc.email, state: a.kyc.state })),
    withdrawals: withdrawals.filter((w) => w.status === 'pending' || w.status === 'sending'),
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
  if (live.live() && approve) stop('In live mode only the identity provider can approve');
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

/** Marks a withdrawal paid (money has left) or gives it back to the customer. */
async function finish(db, w, paid, by) {
  w.status = paid ? 'paid' : 'rejected';
  if (paid) {
    const t = await store.totals(db);
    t.withdrawn += w.amount;
    await store.saveTotals(db, t, by);
  } else {
    const a = await store.account(db, w.uid);
    a.balance += w.amount;
    await store.saveAccount(db, a, by);
  }
  await store.saveWithdrawal(db, w, by);
  await store.record(db, 'withdrawal-finished', { by, uid: w.uid, amount: w.amount, paid });
}

exports.decideWithdrawal = admin(async (req, ctx) => {
  const approve = req.body?.approve === true;
  const send = await store.locked(async (db) => {
    const w = (await store.withdrawals(db)).find((x) => x.id === req.params.id);
    // 'sending' may be approved again: the same reference cannot pay twice. It can no longer be rejected here.
    if (!w || !(w.status === 'pending' || (w.status === 'sending' && approve))) stop('Already decided');
    w.decidedBy = ctx.user.id;
    await store.record(db, 'withdrawal-decision', { by: ctx.user.id, uid: w.uid, amount: w.amount, approve });
    if (live.live() && approve) {
      if (!live.configured()) stop('Payments are not set up');
      w.status = 'sending';
      await store.saveWithdrawal(db, w, ctx.user.id);
      return w;
    }
    await finish(db, w, approve, ctx.user.id);
    return null;
  });
  await audit(req, 'withdrawal-decision', { id: req.params.id, approve });
  if (send) {
    try {
      await live.provider('POST', '/payouts', { reference: send.id, customer: send.uid, amount: send.amount, currency: 'USD' });
    } catch (err) {
      logger.error('Payout call failed', { error: err.message, withdrawal: send.id });
      return stop('The provider did not confirm. The payout is marked as sending; approve again to retry safely.');
    }
  }
  return { ok: true };
});

/** Switching real money on takes two administrators; switching it off takes one. */
exports.arm = admin(async (req, ctx) => {
  if (!live.live()) stop('Only in live mode');
  const on = req.body?.on === true;
  const state = await store.locked(async (db) => {
    const s = await store.settings(db);
    if (!on) Object.assign(s, { armed: false, armBy: null });
    else {
      if (!live.configured()) stop(`Not ready: ${live.missing().length} items are missing`);
      if (s.armed) stop('Already open');
      if (!s.armBy) s.armBy = ctx.user.id;
      else if (s.armBy === ctx.user.id) stop('A second administrator must confirm');
      else Object.assign(s, { armed: true, armBy: null, armedBy: [s.armBy, ctx.user.id] });
    }
    await store.saveSettings(db, s, ctx.user.id);
    const l = config.predict.live;
    await store.record(db, on ? (s.armed ? 'armed' : 'arm-proposed') : 'disarmed', { by: ctx.user.id, approvals: { dcm: l.dcmApproval, clearing: l.clearing, legal: l.legalSignoff } });
    return s;
  });
  await audit(req, 'arm', { on, armed: state.armed === true });
  return { armed: state.armed === true };
});

/**
 * Signed callbacks from the provider. Each changes a pending item once; repeats do nothing.
 * { type, reference, amount }
 */
exports.webhook = async (req, res) => {
  if (!live.live() || !live.verifyWebhook(req.rawBody, req.get('X-Provider-Timestamp'), req.get('X-Provider-Signature'))) return res.status(401).json({ error: 'Bad signature' });
  const { type, reference, amount } = req.body || {};
  const ref = String(reference || '');
  try {
    const result = await store.locked(async (db) => {
      if (type === 'identity.approved' || type === 'identity.rejected') {
        const a = await store.account(db, ref);
        if (a.kyc?.status !== 'pending') return 'ignored';
        a.kyc.status = type === 'identity.approved' ? 'approved' : 'rejected';
        a.kyc.reason = a.kyc.status === 'approved' ? '' : 'Identity could not be verified';
        await store.saveAccount(db, a, 'provider');
        await store.record(db, 'identity-decision', { by: 'provider', uid: a.uid, approve: a.kyc.status === 'approved' });
        return 'done';
      }
      if (type === 'payment.succeeded' || type === 'payment.failed' || type === 'payment.reversed') {
        const d = await store.getDeposit(db, ref);
        const from = type === 'payment.reversed' ? ['settled'] : ['pending'];
        // Money that arrived is credited even if an earlier message said the payment failed.
        if (type === 'payment.succeeded') from.push('failed');
        if (!d || !from.includes(d.status)) return 'ignored';
        const a = await store.account(db, d.uid);
        if (type === 'payment.failed') {
          d.status = 'failed';
          a.deposits = (a.deposits || []).filter((x) => x.at !== d.at); // give the daily limit back
        } else {
          if (amount !== d.amount) { await store.record(db, 'provider-mismatch', { uid: d.uid, deposit: d.id, expected: d.amount, received: amount }); return 'mismatch'; }
          if (type === 'payment.succeeded') {
            d.status = 'settled';
            a.balance += d.amount;
            await credit(db, a, d.amount, 'provider', { deposit: d.id });
          } else {
            // Chargeback: take it back, freeze the account and pull its orders for review.
            d.status = 'reversed';
            a.balance -= d.amount;
            a.suspended = true;
            const t = await store.totals(db);
            t.deposited -= d.amount;
            await store.saveTotals(db, t, 'provider');
            await cancelAllOrders(db, d.uid);
            await store.record(db, 'deposit-reversed', { uid: d.uid, amount: d.amount, deposit: d.id });
          }
        }
        await store.saveAccount(db, a, 'provider');
        await store.saveDeposit(db, d, 'provider');
        return 'done';
      }
      if (type === 'payout.paid' || type === 'payout.failed') {
        const w = (await store.withdrawals(db)).find((x) => x.id === ref);
        if (!w || w.status !== 'sending') return 'ignored';
        if (type === 'payout.paid' && amount !== w.amount) { await store.record(db, 'provider-mismatch', { uid: w.uid, withdrawal: w.id, expected: w.amount, received: amount }); return 'mismatch'; }
        await finish(db, w, type === 'payout.paid', 'provider');
        return 'done';
      }
      return 'ignored';
    });
    return res.status(result === 'mismatch' ? 409 : 200).json({ result });
  } catch (err) {
    logger.error('Provider callback failed', { error: err.message });
    return res.status(500).json({ error: 'Try again' });
  }
};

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
