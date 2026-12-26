'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkOrder, cleanLimits } = require('../../src/backend/services/trading/risk');
const { backtest, rsi } = require('../../src/backend/services/trading/indicators');

const base = () => ({
  order: { symbol: 'QQQ', side: 'buy', qty: 2, limitPrice: 400 },
  limits: cleanLimits(),
  account: { status: 'ACTIVE', equity: '10000', last_equity: '10000', buying_power: '10000' },
  positions: [], openOrders: [], clock: { is_open: true }, ordersToday: 0,
  trade: { p: 400, t: new Date().toISOString() },
});
const run = (change) => { const i = base(); change?.(i); return checkOrder(i).join(' | '); };

test('a normal order passes', () => assert.strictEqual(run(), ''));
test('each limit blocks', () => {
  assert.match(run((i) => { i.order.qty = 3; }), /over your \$1000/);
  assert.match(run((i) => { i.order.qty = 1.5; }), /whole number/);
  assert.match(run((i) => { i.order.symbol = 'TSLA'; }), /allowed list/);
  assert.match(run((i) => { i.clock.is_open = false; }), /closed/);
  assert.match(run((i) => { i.trade.t = '2020-01-01T00:00:00Z'; }), /recent price/);
  assert.match(run((i) => { i.order.limitPrice = 450; }), /2%/);
  assert.match(run((i) => { i.account.equity = '9700'; }), /Daily loss/);
  assert.match(run((i) => { i.ordersToday = 5; }), /order count/);
  assert.match(run((i) => { i.positions = [{ symbol: 'QQQ', qty: '12', market_value: '4800' }]; }), /Position would exceed/);
  assert.match(run((i) => { i.account.equity = '500'; i.account.last_equity = '500'; }), /borrowed/);
  assert.match(run((i) => { i.order.side = 'sell'; }), /no short selling/);
});
test('missing data fails closed', () => {
  assert.notStrictEqual(run((i) => { i.account = null; }), '');
  assert.notStrictEqual(run((i) => { i.trade = null; }), '');
  assert.notStrictEqual(run((i) => { i.positions = null; }), '');
});
test('limits cannot exceed the hard caps', () => assert.strictEqual(cleanLimits({ maxOrderUsd: 1e12 }).maxOrderUsd, 25000));
test('indicators and backtest', () => {
  assert.strictEqual(rsi(Array.from({ length: 30 }, (_, i) => i)), 100);
  const bars = Array.from({ length: 200 }, (_, i) => ({ t: new Date(Date.UTC(2025, 0, 1 + i)).toISOString(), o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i }));
  const r = backtest(bars);
  assert.ok(r.returnPct > 0 && r.maxDrawdownPct < 1 && r.trades === 0);
});
