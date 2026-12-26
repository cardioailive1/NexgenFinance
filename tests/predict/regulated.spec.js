'use strict';
const test = require('node:test');
const assert = require('node:assert');
const r = require('../../src/backend/services/predict/regulated');

const NOW = Date.parse('2027-03-10T12:00:00Z');
const person = { name: 'Ann Lee', dob: '1990-05-05', address: '1 Test Street, Albany', state: 'ny' };
const ready = () => ({ balance: 0, kyc: { status: 'approved', state: 'NY' }, accepted: r.DISCLOSURE_VERSION });

test('identity: age, state, screening and manual review', () => {
  const check = (patch) => r.screenIdentity({ ...person, ...patch }, ['NY'], NOW).status;
  assert.equal(check({}), 'approved');
  assert.equal(check({ dob: '2009-03-11' }), 'rejected'); // 18 tomorrow
  assert.equal(check({ dob: '2009-03-10' }), 'approved'); // 18 today
  assert.equal(check({ state: 'TX' }), 'rejected');
  assert.equal(check({ name: 'Sam Sanctioned' }), 'rejected');
  assert.equal(check({ name: 'Sam Review' }), 'pending');
  assert.equal(r.screenIdentity(person, [], NOW).status, 'rejected'); // no states opened
});

test('accounts are blocked until every gate is passed', () => {
  assert.equal(r.blocked(ready(), ['NY'], NOW), null);
  for (const patch of [{ kyc: null }, { accepted: 'old' }, { suspended: true }, { excludedUntil: '2027-04-01T00:00:00Z' }]) assert.ok(r.blocked({ ...ready(), ...patch }, ['NY'], NOW));
  assert.ok(r.blocked(ready(), ['NJ'], NOW));
});

test('deposit limit uses the lower limit over a rolling day', () => {
  const a = { ...ready(), ownLimit: 5000 };
  r.deposit(a, 3000, 100000, NOW);
  assert.throws(() => r.deposit(a, 3000, 100000, NOW + 3600e3), /limit/);
  r.deposit(a, 3000, 100000, NOW + 25 * 3600e3);
  assert.equal(a.balance, 6000);
  for (const bad of [0, -100, 10.5, NaN]) assert.throws(() => r.deposit(a, bad, 100000, NOW));
});

test('reconciliation catches a missing cent', () => {
  const state = { totals: { deposited: 10000, withdrawn: 1000 }, accounts: [{ balance: 6000 }], markets: [{ id: 'm', positions: { a: 20, b: -20 } }], withdrawals: [{ status: 'pending', amount: 1000 }] };
  assert.equal(r.reconcile(state).ok, true);
  state.accounts[0].balance -= 1;
  assert.deepEqual([r.reconcile(state).ok, r.reconcile(state).difference], [false, 1]);
});

test('surveillance flags back-and-forth trading, self-matching and price jumps', () => {
  const t = (at, takerSide, yesPrice) => ({ type: 'trade', market: 'm', maker: 'a', taker: 'b', takerSide, yesPrice, qty: 5, at });
  const records = [t('2027-01-01T00:00:01Z', 'yes', 50), t('2027-01-01T00:00:02Z', 'no', 50), t('2027-01-01T00:00:03Z', 'yes', 90), t('2027-01-01T00:00:04Z', 'no', 90),
    { type: 'order', uid: 'a', market: 'm', orderId: 'o', cancelled: 3, at: '2027-01-01T00:00:05Z' }];
  const types = r.surveil(records, [{ id: 'm', positions: {}, closesAt: '2027-06-01T00:00:00Z' }]).map((a) => a.type);
  for (const want of ['wash-pattern', 'self-match', 'price-jump']) assert.ok(types.includes(want), want);
});
