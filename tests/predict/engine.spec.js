'use strict';
const test = require('node:test');
const assert = require('node:assert');
const e = require('../../src/backend/services/predict/engine');

const NOW = Date.parse('2027-01-01T00:00:00Z');
const newMarket = (id = 'm') => ({ id, title: id, status: 'open', closesAt: '2027-06-01T00:00:00Z', orders: [], positions: {}, trades: [], volume: 0, last: null });
const acct = (balance = 100000) => ({ balance, history: [] });
let n = 0;
const place = (w, uid, side, price, qty, market = w.markets[0]) =>
  e.placeOrder({ markets: w.markets, market, accounts: w.accounts, uid, side, price, qty, id: `o${++n}`, now: NOW, feeBps: w.feeBps || 0 });
const world = () => ({ markets: [newMarket()], accounts: { a: acct(), b: acct(), c: acct() } });
/** Money is never created or lost: balances plus 100c per open YES/NO pair. */
const total = (w) => Object.values(w.accounts).reduce((s, a) => s + a.balance, 0) +
  w.markets.reduce((s, m) => s + 100 * Object.values(m.positions).reduce((t, p) => t + Math.max(0, p), 0), 0);

test('yes and no orders match when prices reach 100, at the resting price', () => {
  const w = world();
  assert.equal(place(w, 'a', 'yes', 60, 10).resting, 10);
  assert.equal(place(w, 'b', 'no', 45, 10).filled, 10);
  assert.deepEqual([w.accounts.a.balance, w.accounts.b.balance], [100000 - 600, 100000 - 400]);
  assert.deepEqual(w.markets[0].positions, { a: 10, b: -10 });
});

test('best price fills first, then oldest', () => {
  const w = world();
  place(w, 'a', 'no', 30, 5); place(w, 'b', 'no', 40, 5);
  place(w, 'c', 'yes', 70, 5);
  assert.deepEqual(w.markets[0].positions, { b: -5, c: 5 });
});

test('closing a position needs no spare cash and returns the money', () => {
  const w = world();
  w.accounts.a.balance = 600;
  place(w, 'a', 'yes', 60, 10); place(w, 'b', 'no', 40, 10);
  assert.equal(w.accounts.a.balance, 0);
  place(w, 'c', 'yes', 70, 10);
  place(w, 'a', 'no', 30, 10); // sells the YES at 70
  assert.equal(w.accounts.a.balance, 700);
  assert.equal(w.markets[0].positions.a, undefined);
});

test('funds reserved by one market cannot be spent in another', () => {
  const w = { markets: [newMarket('m1'), newMarket('m2')], accounts: { a: acct(500) } };
  place(w, 'a', 'yes', 50, 10);
  assert.throws(() => place(w, 'a', 'yes', 1, 1, w.markets[1]), /Not enough/);
});

test('nobody trades with themselves', () => {
  const w = world();
  place(w, 'a', 'yes', 60, 5);
  const r = place(w, 'a', 'no', 50, 5);
  assert.deepEqual([r.filled, r.resting, r.cancelled], [0, 0, 5]);
});

test('bad input and closed markets are refused', () => {
  const w = world();
  for (const [p, q] of [[0, 1], [100, 1], [50, 0], [50, 1.5], [NaN, 1], [50, 1001]]) assert.throws(() => place(w, 'a', 'yes', p, q), e.Rejected);
  w.markets[0].closesAt = '2026-01-01T00:00:00Z';
  assert.throws(() => place(w, 'a', 'yes', 50, 1), /closed/);
});

test('settlement pays winners; void pays both sides 50', () => {
  for (const [outcome, a, b] of [['yes', 100400, 99600], ['no', 99400, 100600], ['void', 99900, 100100]]) {
    const w = world();
    place(w, 'a', 'yes', 60, 10); place(w, 'b', 'no', 40, 10);
    e.settle(w.markets[0], w.accounts, outcome, NOW);
    assert.deepEqual([w.accounts.a.balance, w.accounts.b.balance], [a, b]);
    assert.throws(() => e.settle(w.markets[0], w.accounts, outcome, NOW), /Already/);
  }
});

test('20,000 random orders: money is conserved and nobody can overspend', () => {
  let seed = 7;
  const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; };
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const w = { markets: [newMarket('m1'), newMarket('m2')], accounts: Object.fromEntries(ids.map((i) => [i, acct(3000)])) };
  const start = total(w);
  for (let i = 0; i < 20000; i++) {
    const uid = ids[rnd(5)], m = w.markets[rnd(2)];
    const mine = m.orders.filter((o) => o.uid === uid);
    if (mine.length && rnd(5) === 0) e.cancelOrder(m, uid, mine[rnd(mine.length)].id);
    else try { place(w, uid, rnd(2) ? 'yes' : 'no', 1 + rnd(99), 1 + rnd(40), m); } catch (err) { if (!(err instanceof e.Rejected)) throw err; }
    assert.equal(total(w), start);
    for (const u of ids) assert.ok(e.available(w.markets, w.accounts[u], u) >= 0, `overspent at step ${i}`);
  }
  assert.ok(w.markets[0].volume > 1000);
  for (const m of w.markets) e.settle(m, w.accounts, 'yes', NOW);
  assert.equal(total(w), start);
});

test('fee is rate x contracts x P x (1-P), rounded up, paid only by the incoming order', () => {
  assert.equal(e.takerFee([[100, 50]], 900), 225);
  assert.equal(e.takerFee([[100, 50]], 700), 175);
  assert.equal(e.takerFee([[1, 99]], 900), 1);
  assert.equal(e.takerFee([[100, 50]], 0), 0);
  const w = { ...world(), feeBps: 900 };
  place(w, 'a', 'yes', 50, 100);
  assert.equal(place(w, 'b', 'no', 50, 100).fee, 225);
  assert.deepEqual([w.accounts.a.balance, w.accounts.b.balance], [95000, 95000 - 225]);
});

test('an order must cover its fee, but closing a position never needs spare cash', () => {
  const w = { ...world(), feeBps: 900 };
  place(w, 'b', 'no', 50, 10);
  w.accounts.a.balance = 500;
  assert.throws(() => place(w, 'a', 'yes', 50, 10), /Not enough/);
  w.accounts.a.balance = 500 + 23;
  place(w, 'a', 'yes', 50, 10);
  assert.equal(w.accounts.a.balance, 0);
  place(w, 'c', 'yes', 99, 10);
  place(w, 'a', 'no', 1, 10);
  assert.ok(w.accounts.a.balance > 0);
});

test('20,000 random orders with fees: every cent is accounted for and nobody overdraws', () => {
  let seed = 11, fees = 0;
  const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; };
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const w = { feeBps: 900, markets: [newMarket('m1'), newMarket('m2')], accounts: Object.fromEntries(ids.map((i) => [i, acct(3000)])) };
  const start = total(w);
  for (let i = 0; i < 20000; i++) {
    const uid = ids[rnd(5)], m = w.markets[rnd(2)];
    const mine = m.orders.filter((o) => o.uid === uid);
    if (mine.length && rnd(5) === 0) e.cancelOrder(m, uid, mine[rnd(mine.length)].id);
    else try { fees += place(w, uid, rnd(2) ? 'yes' : 'no', 1 + rnd(99), 1 + rnd(40), m).fee; } catch (err) { if (!(err instanceof e.Rejected)) throw err; }
    assert.equal(total(w) + fees, start);
    for (const u of ids) assert.ok(e.available(w.markets, w.accounts[u], u) >= 0, `overdrawn at step ${i}`);
  }
  assert.ok(fees > 0);
});
