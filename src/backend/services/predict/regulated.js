'use strict';
/** Rules for the regulated flow (pure functions), shared by test (simulated money) and live. */
const { Rejected } = require('./engine');

const DISCLOSURE_VERSION = 'draft-1';
const DISCLOSURES = [
  'Event contracts are risky. You can lose everything you pay for a contract.',
  'Prices reflect other traders\u2019 orders. They are not advice or a forecast from NexGen.',
  'Orders are final once matched.',
  'You may not trade on information you are not allowed to use, or on outcomes you can influence.',
  'This is a test environment. All money shown is simulated.',
];
const MAX_DEPOSIT = 100000 * 100;

/** What still stands between this build and real customers. Shown to administrators. */
const LAUNCH_BLOCKERS = [
  'CFTC designation as a contract market (DCM)',
  'Clearing through a registered derivatives clearing organization (DCO)',
  'Approved rulebook, compliance manual and contract terms',
  'Identity, sanctions and fraud screening from a licensed vendor, connected and tested',
  'Segregated customer funds with a bank and payment provider, connected and tested',
  'Surveillance and compliance staff, and a chief compliance officer',
  'Independent security test, disaster recovery plan and capacity testing',
  'Legal position for each state served',
];

const age = (dob, now) => {
  const d = new Date(`${dob}T00:00:00Z`), n = new Date(now);
  const years = n.getUTCFullYear() - d.getUTCFullYear();
  const before = n.getUTCMonth() < d.getUTCMonth() || (n.getUTCMonth() === d.getUTCMonth() && n.getUTCDate() < d.getUTCDate());
  return years - (before ? 1 : 0);
};

/** Simulated identity check. A real vendor replaces this; names containing REVIEW or SANCTIONED exercise the other paths. */
function screenIdentity({ name, dob, address, state }, allowedStates, now, { simulated = true } = {}) {
  const clean = { name: String(name || '').trim(), dob: String(dob || ''), address: String(address || '').trim(), state: String(state || '').trim().toUpperCase() };
  if (clean.name.length < 3 || clean.name.length > 120) throw new Rejected('Enter your full legal name');
  if (clean.address.length < 8 || clean.address.length > 200) throw new Rejected('Enter your home address');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean.dob) || Number.isNaN(Date.parse(clean.dob))) throw new Rejected('Enter your date of birth');
  if (!/^[A-Z]{2}$/.test(clean.state)) throw new Rejected('Enter your two-letter state');
  let status = 'approved', reason = '';
  if (age(clean.dob, now) < 18) { status = 'rejected'; reason = 'You must be at least 18'; }
  else if (!allowedStates.includes(clean.state)) { status = 'rejected'; reason = 'Not available in your state'; }
  else if (simulated && /sanctioned/i.test(clean.name)) { status = 'rejected'; reason = 'Identity screening failed'; }
  else if (simulated && /review/i.test(clean.name)) { status = 'pending'; reason = 'Waiting for a compliance review'; }
  return { identity: clean, status, reason };
}

/** Why this account may not trade or add money, or null. */
function blocked(account, allowedStates, now, version = DISCLOSURE_VERSION) {
  if (account.suspended) return 'Your trading is suspended. Contact support.';
  if (account.kyc?.status !== 'approved') return 'Verify your identity first';
  if (!allowedStates.includes(account.kyc.state)) return 'Not available in your state';
  if (account.accepted !== version) return 'Accept the current risk disclosures first';
  if (account.excludedUntil && Date.parse(account.excludedUntil) > now) return `You excluded yourself until ${account.excludedUntil.slice(0, 10)}`;
  return null;
}

const dollars = (amount) => {
  if (!Number.isInteger(amount) || amount < 100 || amount > MAX_DEPOSIT) throw new Rejected('Amount must be at least $1.00 and no more than $100,000');
  return amount;
};

/** Daily deposit limit: the lower of the platform limit and the customer's own, over a rolling 24 hours. */
function deposit(account, amount, platformLimit, now) {
  dollars(amount);
  const limit = Math.min(platformLimit, account.ownLimit ?? platformLimit);
  account.deposits = (account.deposits || []).filter((d) => now - Date.parse(d.at) < 864e5);
  if (account.deposits.reduce((s, d) => s + d.amount, 0) + amount > limit) throw new Rejected(`This would pass your daily deposit limit of $${(limit / 100).toFixed(2)}`);
  account.deposits.push({ at: new Date(now).toISOString(), amount });
  account.balance += amount;
}

/** Customer money held must equal what is owed: balances, collateral in open contracts and unpaid withdrawals. */
function reconcile({ totals, accounts, markets, withdrawals }) {
  const bank = totals.deposited - totals.withdrawn;
  const balances = accounts.reduce((s, a) => s + a.balance, 0);
  const collateral = markets.reduce((s, m) => s + 100 * Object.values(m.positions).reduce((t, p) => t + Math.max(0, p), 0), 0);
  // A withdrawal being sent is still owed until the provider confirms it.
  const pending = withdrawals.filter((w) => w.status === 'pending' || w.status === 'sending').reduce((s, w) => s + w.amount, 0);
  // Fees are the operator's, but sit in the same bank until they are moved out.
  const fees = totals.fees || 0;
  const difference = bank - balances - collateral - pending - fees;
  const unmatched = markets.filter((m) => Object.values(m.positions).reduce((s, p) => s + p, 0) !== 0).map((m) => m.id);
  return { bank, balances, collateral, pending, fees, difference, unmatched, ok: difference === 0 && unmatched.length === 0 };
}

/** Flags patterns for a person to review. A flag is not a finding. */
function surveil(records, markets) {
  const alerts = [];
  const add = (type, key, detail, at) => alerts.push({ id: `${type}:${key}`, type, detail, at });
  const trades = records.filter((r) => r.type === 'trade').sort((a, b) => a.at.localeCompare(b.at));
  const orders = records.filter((r) => r.type === 'order');

  for (const o of orders) if (o.cancelled > 0) add('self-match', o.orderId, `User ${o.uid} crossed their own order in market ${o.market}`, o.at);

  const pairs = new Map();
  for (const t of trades) {
    const [a, b] = [t.maker, t.taker].sort();
    const key = `${t.market}:${a}:${b}`;
    const p = pairs.get(key) || pairs.set(key, { a: 0, b: 0, at: t.at, t }).get(key);
    // Which of the pair ended up buying YES tells the direction of the trade.
    const yesBuyer = t.takerSide === 'yes' ? t.taker : t.maker;
    p[yesBuyer === a ? 'a' : 'b'] += 1; p.at = t.at;
  }
  for (const [key, p] of pairs) if (p.a >= 2 && p.b >= 2) add('wash-pattern', key, `The same two users traded back and forth in market ${p.t.market} (users ${p.t.maker}, ${p.t.taker})`, p.at);

  const byUser = new Map();
  for (const o of orders) { const u = byUser.get(o.uid) || byUser.set(o.uid, { n: 0, c: 0, at: o.at }).get(o.uid); u.n += 1; u.at = o.at; }
  for (const c of records.filter((r) => r.type === 'cancel')) { const u = byUser.get(c.uid); if (u) u.c += 1; }
  for (const [uid, u] of byUser) if (u.n >= 10 && u.c / u.n > 0.8) add('heavy-cancelling', uid, `User ${uid} cancelled ${u.c} of ${u.n} orders`, u.at);

  for (const m of markets) {
    const open = Object.values(m.positions).reduce((s, p) => s + Math.max(0, p), 0);
    if (open < 100) continue;
    for (const [uid, p] of Object.entries(m.positions)) if (Math.abs(p) / open > 0.25) add('concentration', `${m.id}:${uid}`, `User ${uid} holds ${Math.abs(p)} of ${open} open contracts in market ${m.id}`, m.createdAt);
  }

  const last = new Map();
  const closes = new Map(markets.map((m) => [m.id, Date.parse(m.closesAt)]));
  for (const t of trades) {
    const prev = last.get(t.market);
    if (prev !== undefined && Math.abs(t.yesPrice - prev) >= 25) add('price-jump', `${t.market}:${t.at}`, `Yes price moved from ${prev}c to ${t.yesPrice}c in market ${t.market}`, t.at);
    last.set(t.market, t.yesPrice);
    if (t.qty >= 100 && closes.has(t.market) && closes.get(t.market) - Date.parse(t.at) < 3e5) add('late-size', `${t.market}:${t.at}`, `${t.qty} contracts traded in the last five minutes of market ${t.market}`, t.at);
  }
  return alerts.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

module.exports = { DISCLOSURE_VERSION, DISCLOSURES, LAUNCH_BLOCKERS, screenIdentity, blocked, deposit, dollars, reconcile, surveil, age };
