'use strict';
/**
 * Hard limits. Pure function: the model cannot override it, and anything
 * missing or unreadable counts as a failure.
 */
const DEFAULTS = { maxOrderUsd: 1000, maxPositionUsd: 5000, maxDailyLossUsd: 200, maxOrdersPerDay: 5, symbols: ['SPY', 'QQQ', 'DIA', 'IWM'] };
const CAPS = { maxOrderUsd: 25000, maxPositionUsd: 100000, maxDailyLossUsd: 5000, maxOrdersPerDay: 50 };
const PRICE_BAND = 0.02;
const MAX_PRICE_AGE_MS = 15 * 60 * 1000;

function cleanLimits(input = {}) {
  const out = { ...DEFAULTS };
  for (const key of Object.keys(CAPS)) {
    const n = Number(input[key]);
    if (Number.isFinite(n) && n > 0) out[key] = Math.min(Math.floor(n), CAPS[key]);
  }
  if (Array.isArray(input.symbols)) {
    const symbols = input.symbols.map((s) => String(s).trim().toUpperCase()).filter((s) => /^[A-Z]{1,5}$/.test(s));
    if (symbols.length) out.symbols = [...new Set(symbols)].slice(0, 30);
  }
  return out;
}

function checkOrder({ order, limits, account, positions, openOrders, trade, clock, ordersToday, now = Date.now() }) {
  const fail = [];
  const { symbol, side, qty, limitPrice } = order;
  const price = Number(trade?.p);
  const equity = Number(account?.equity);
  const lastEquity = Number(account?.last_equity);
  if (!['buy', 'sell'].includes(side)) fail.push('Side must be buy or sell');
  if (!Number.isInteger(qty) || qty < 1) fail.push('Quantity must be a whole number of shares');
  if (!(limitPrice > 0)) fail.push('A limit price is required');
  if (!limits.symbols.includes(symbol)) fail.push(`${symbol} is not on your allowed list`);
  if (!clock?.is_open) fail.push('The market is closed');
  if (account?.trading_blocked || account?.account_blocked || account?.status !== 'ACTIVE') fail.push('The broker account is not able to trade');
  if (!(price > 0) || !(now - Date.parse(trade?.t) <= MAX_PRICE_AGE_MS)) fail.push('No recent price is available');
  else if (Math.abs(limitPrice - price) / price > PRICE_BAND) fail.push('Limit price is more than 2% from the last trade');
  if (!Number.isFinite(equity) || !Number.isFinite(lastEquity) || !Array.isArray(positions) || !Array.isArray(openOrders)) {
    fail.push('Account data is incomplete');
    return fail;
  }

  if (openOrders.some((o) => o.symbol === symbol && o.side !== side)) fail.push('You have an open order on the other side of this symbol (possible self-trade)');
  const notional = qty * limitPrice;
  if (!(notional <= limits.maxOrderUsd)) fail.push(`Order value is over your $${limits.maxOrderUsd} limit`);
  if (!(ordersToday < limits.maxOrdersPerDay)) fail.push('Daily order count reached');

  const open = (o) => (Number(o.qty) - Number(o.filled_qty || 0)) * Number(o.limit_price || price);
  const held = positions.find((p) => p.symbol === symbol);
  if (side === 'buy') {
    const openBuys = openOrders.filter((o) => o.side === 'buy');
    const inSymbol = Math.abs(Number(held?.market_value || 0)) + openBuys.filter((o) => o.symbol === symbol).reduce((s, o) => s + open(o), 0);
    const total = positions.reduce((s, p) => s + Math.abs(Number(p.market_value)), 0) + openBuys.reduce((s, o) => s + open(o), 0);
    if (!(inSymbol + notional <= limits.maxPositionUsd)) fail.push(`Position would exceed your $${limits.maxPositionUsd} limit`);
    if (!(total + notional <= equity)) fail.push('Order would use borrowed money (no leverage allowed)');
    if (!(notional <= Number(account.buying_power))) fail.push('Not enough buying power');
    if (!(lastEquity - equity < limits.maxDailyLossUsd)) fail.push('Daily loss limit reached: only sells are allowed');
  } else if (side === 'sell') {
    const selling = openOrders.filter((o) => o.symbol === symbol && o.side === 'sell').reduce((s, o) => s + Number(o.qty) - Number(o.filled_qty || 0), 0);
    if (!(qty <= Number(held?.qty || 0) - selling)) fail.push('You can only sell shares you hold (no short selling)');
  }
  return fail;
}

module.exports = { checkOrder, cleanLimits, DEFAULTS, CAPS };
