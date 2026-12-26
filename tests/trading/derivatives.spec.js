'use strict';
const test = require('node:test');
const assert = require('node:assert');
process.env.DATABASE_URL = process.env.DATABASE_URL || 'x';
for (const k of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || k;
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '0'.repeat(64);
for (const k of ['NEXGEN_API_KEY', 'NEXGEN_BASE_URL']) process.env[k] = process.env[k] || 'x';
const { check, cleanLimits } = require('../../src/backend/services/trading/instruments');
const oauth = require('../../src/backend/services/trading/ibkr/oauth');

const base = () => ({
  product: 'future', order: { side: 'buy', qty: 1, limitPrice: 6000 },
  contract: { conid: 1, root: 'MES', multiplier: 5, daysToExpiry: 40 },
  quote: { bid: 5999.75, ask: 6000.25, realtime: true },
  account: { equity: 50000, availableFunds: 40000, dailyPnl: 0 },
  positions: [], openOrders: [], preview: { marginAfter: 2400 }, ordersToday: 0, limits: cleanLimits(),
});

test('a micro future inside limits passes', () => assert.deepStrictEqual(check(base()), []));

test('each futures control blocks', () => {
  for (const change of [
    { quote: { bid: 5999, ask: 6001, realtime: false } }, { preview: null }, { preview: { marginAfter: 20000 } },
    { account: { equity: 50000, availableFunds: 40000, dailyPnl: -600 } }, { account: { equity: NaN } },
    { contract: { conid: 1, root: 'MES', multiplier: 5, daysToExpiry: 2 } }, { contract: { conid: 1, root: 'ES', multiplier: 50, daysToExpiry: 40 } },
    { order: { side: 'sell', qty: 1, limitPrice: 6000 } }, { order: { side: 'buy', qty: 2, limitPrice: 6000 } }, { ordersToday: 5 },
  ]) assert.ok(check({ ...base(), ...change }).length, JSON.stringify(change));
});

test('limits cannot exceed ceilings or add unknown symbols', () => {
  const l = cleanLimits({ maxContracts: 999, maxMarginPct: 100, futures: ['CL'] });
  assert.strictEqual(l.maxContracts, 10);
  assert.strictEqual(l.maxMarginPct, 50);
  assert.deepStrictEqual(l.futures, ['MES', 'MNQ', 'MYM', 'M2K']);
});

test('OAuth helpers', () => {
  assert.strictEqual(oauth.javaBytes(0x80n).toString('hex'), '0080');
  assert.strictEqual(oauth.modPow(4n, 13n, 497n), 445n);
  assert.strictEqual(oauth.baseString('GET', 'https://a.b/c', { b: '2', a: '1' }), 'GET&https%3A%2F%2Fa.b%2Fc&a%3D1%26b%3D2');
});
