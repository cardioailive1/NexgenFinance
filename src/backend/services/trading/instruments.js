'use strict';
/** What can be traded through IBKR, and the hard limits for it. Pure functions. */
const FUTURES = { MES: 5, MNQ: 2, MYM: 0.5, M2K: 5, ES: 50, NQ: 20, YM: 5, RTY: 50 }; // contract multipliers
const INDEXES = ['XSP', 'DJX', 'SPX', 'NDX', 'RUT'];
const ETFS = ['SPY', 'QQQ', 'DIA', 'IWM'];
const PRODUCTS = ['etf', 'future', 'index_option'];

// [default, ceiling]
const LIMITS = {
  maxOrderUsd: [1000, 25000], maxPositionUsd: [5000, 100000], maxOrdersPerDay: [5, 50], maxDailyLossUsd: [500, 10000],
  maxContracts: [1, 10], maxNotionalUsd: [50000, 1000000], maxMarginPct: [25, 50],
  maxPremiumUsd: [500, 10000], maxPremiumAtRiskUsd: [2000, 50000],
};
const LISTS = { etfs: [ETFS, ETFS], futures: [['MES', 'MNQ', 'MYM', 'M2K'], Object.keys(FUTURES)], indexes: [['XSP', 'DJX'], INDEXES] };

function cleanLimits(input = {}) {
  const out = {};
  for (const [k, [def, cap]] of Object.entries(LIMITS)) {
    const n = Number(input[k]);
    out[k] = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), cap) : def;
  }
  for (const [k, [def, all]] of Object.entries(LISTS)) {
    const picked = Array.isArray(input[k]) ? input[k].map((s) => String(s).trim().toUpperCase()).filter((s) => all.includes(s)) : [];
    out[k] = picked.length ? [...new Set(picked)] : def;
  }
  return out;
}

function check({ product, order, contract, quote, account, positions, openOrders, preview, ordersToday, limits }) {
  const fail = [];
  const { side, qty, limitPrice } = order;
  const allowed = { etf: limits.etfs, future: limits.futures, index_option: limits.indexes }[product];
  if (!allowed) return ['Unknown product'];
  if (!['buy', 'sell'].includes(side)) fail.push('Side must be buy or sell');
  if (!Number.isInteger(qty) || qty < 1) fail.push('Quantity must be a whole number');
  if (!(limitPrice > 0)) fail.push('A limit price is required');
  if (!allowed.includes(contract.root)) fail.push(`${contract.root} is not on your allowed list`);
  const mid = (quote?.bid + quote?.ask) / 2;
  if (!quote?.realtime || !(quote.bid > 0) || !(quote.ask >= quote.bid)) fail.push('No real-time bid and ask (check your market data subscription and market hours)');
  else {
    const band = product === 'index_option' ? Math.max(mid * 0.1, 0.05) : mid * (product === 'future' ? 0.01 : 0.02);
    if (!(Math.abs(limitPrice - mid) <= band)) fail.push('Limit price is too far from the current market');
  }
  if (![account?.equity, account?.availableFunds, account?.dailyPnl].every(Number.isFinite) || !Array.isArray(positions) || !Array.isArray(openOrders)) {
    fail.push('Account data is incomplete');
    return fail;
  }
  if (!(ordersToday < limits.maxOrdersPerDay)) fail.push('Daily order count reached');

  const open = openOrders.filter((o) => o.open);
  const held = positions.filter((p) => p.conid === contract.conid).reduce((s, p) => s + p.qty, 0);
  if (open.some((o) => o.conid === contract.conid && o.side !== side)) fail.push('You have an open order on the other side of this contract (possible self-trade)');

  if (side === 'sell') {
    const selling = open.filter((o) => o.conid === contract.conid && o.side === 'sell').reduce((s, o) => s + o.remaining, 0);
    if (!(qty <= held - selling)) fail.push('You can only sell what you hold (no short selling or option writing)');
    return fail;
  }

  if (!(account.dailyPnl > -limits.maxDailyLossUsd)) fail.push('Daily loss limit reached: only closing orders are allowed');
  const multiplier = contract.multiplier;
  if (product === 'etf') {
    const value = qty * limitPrice;
    const stock = positions.filter((p) => p.type === 'STK');
    const buys = open.filter((o) => o.type === 'STK' && o.side === 'buy');
    const sum = (rows, f) => rows.reduce((s, r) => s + Math.abs(f(r)), 0);
    const inSymbol = sum(stock.filter((p) => p.conid === contract.conid), (p) => p.value) + sum(buys.filter((o) => o.conid === contract.conid), (o) => o.remaining * (o.price || limitPrice));
    if (!(value <= limits.maxOrderUsd)) fail.push(`Order value is over your $${limits.maxOrderUsd} limit`);
    if (!(inSymbol + value <= limits.maxPositionUsd)) fail.push(`Position would exceed your $${limits.maxPositionUsd} limit`);
    if (!(sum(stock, (p) => p.value) + sum(buys, (o) => o.remaining * (o.price || limitPrice)) + value <= account.equity)) fail.push('Order would use borrowed money');
    return fail;
  }

  if (!(multiplier > 0)) fail.push('Contract multiplier is unknown');
  const minDays = product === 'future' ? 5 : 2;
  if (!(contract.daysToExpiry >= minDays)) fail.push(`No new positions within ${minDays} days of expiry`);
  if (!preview || preview.error || !Number.isFinite(preview.marginAfter)) fail.push(preview?.error || 'The broker margin preview is unavailable');

  if (product === 'future') {
    const count = positions.filter((p) => p.type === 'FUT' && p.root === contract.root).reduce((s, p) => s + Math.abs(p.qty), 0)
      + open.filter((o) => o.side === 'buy' && o.root === contract.root && o.type === 'FUT').reduce((s, o) => s + o.remaining, 0) + qty;
    if (!(count <= limits.maxContracts)) fail.push(`Over your ${limits.maxContracts}-contract limit`);
    if (!(count * limitPrice * multiplier <= limits.maxNotionalUsd)) fail.push(`Contract value is over your $${limits.maxNotionalUsd} exposure limit`);
    if (!(preview?.marginAfter <= account.equity * limits.maxMarginPct / 100)) fail.push(`Margin would pass ${limits.maxMarginPct}% of account equity`);
  } else {
    const premium = qty * limitPrice * multiplier;
    const atRisk = positions.filter((p) => p.type === 'OPT').reduce((s, p) => s + Math.abs(p.value), 0)
      + open.filter((o) => o.side === 'buy' && o.type === 'OPT').reduce((s, o) => s + o.remaining * o.price * 100, 0) + premium;
    if (!(qty <= limits.maxContracts)) fail.push(`Over your ${limits.maxContracts}-contract limit`);
    if (!(premium <= limits.maxPremiumUsd)) fail.push(`Premium is over your $${limits.maxPremiumUsd} limit`);
    if (!(atRisk <= limits.maxPremiumAtRiskUsd)) fail.push(`Total option premium at risk would pass $${limits.maxPremiumAtRiskUsd}`);
    if (!(premium <= account.availableFunds)) fail.push('Not enough available funds');
  }
  return fail;
}

module.exports = { check, cleanLimits, FUTURES, INDEXES, ETFS, PRODUCTS };
