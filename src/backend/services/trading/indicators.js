'use strict';
const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sma = (values, n) => values.map((_, i) => (i + 1 < n ? null : avg(values.slice(i + 1 - n, i + 1))));
const round = (n) => (n === null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);

function rsi(closes, n = 14) {
  if (closes.length <= n) return null;
  let gain = 0, loss = 0;
  for (let i = closes.length - n; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

function summary(bars) {
  const closes = bars.map((b) => b.c);
  const last = (a) => a[a.length - 1];
  const month = bars.slice(-20);
  return {
    lastClose: round(last(closes)), sma20: round(last(sma(closes, 20))), sma50: round(last(sma(closes, 50))),
    rsi14: round(rsi(closes)), high20: round(Math.max(...month.map((b) => b.h))), low20: round(Math.min(...month.map((b) => b.l))),
    change20dPct: closes.length > 20 ? round((last(closes) / closes[closes.length - 21] - 1) * 100) : null,
  };
}

/** Long-only moving-average crossover. Signals at the close, fills next open with slippage. */
function backtest(bars, fast = 20, slow = 50, slippage = 0.0005) {
  if (bars.length < slow + 30) throw new Error('Not enough price history for this backtest');
  const closes = bars.map((b) => b.c);
  const f = sma(closes, fast), s = sma(closes, slow);
  let cash = 10000, shares = 0, entry = 0, peak = cash, drawdown = 0;
  const trades = [];
  const curve = [];
  for (let i = slow; i < bars.length; i++) {
    const want = f[i - 1] > s[i - 1];
    if (want && !shares) { entry = bars[i].o * (1 + slippage); shares = cash / entry; cash = 0; }
    else if (!want && shares) { const exit = bars[i].o * (1 - slippage); cash = shares * exit; trades.push(exit / entry - 1); shares = 0; }
    const value = cash + shares * bars[i].c;
    peak = Math.max(peak, value);
    drawdown = Math.max(drawdown, 1 - value / peak);
    curve.push({ t: bars[i].t.slice(0, 10), v: round(value) });
  }
  return {
    fast, slow, from: curve[0].t, to: curve[curve.length - 1].t,
    returnPct: round((curve[curve.length - 1].v / 10000 - 1) * 100),
    buyHoldPct: round((closes[closes.length - 1] / bars[slow].o - 1) * 100),
    maxDrawdownPct: round(drawdown * 100),
    trades: trades.length,
    winRatePct: trades.length ? round((trades.filter((t) => t > 0).length / trades.length) * 100) : null,
    curve,
  };
}

module.exports = { sma, rsi, summary, backtest };
