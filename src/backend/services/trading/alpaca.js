'use strict';
/** Minimal Alpaca client. `keys` = { id, secret }, `env` = 'paper' | 'live'. */
const config = require('../../config');

async function request(keys, base, path, { method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'APCA-API-KEY-ID': keys.id, 'APCA-API-SECRET-KEY': keys.secret, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* non-JSON */ }
  if (!res.ok) {
    const err = new Error(`Broker ${res.status}: ${data?.message || text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function client(keys, env) {
  const trade = env === 'live' ? config.trading.liveUrl : config.trading.paperUrl;
  const data = config.trading.dataUrl;
  const t = (path, opts) => request(keys, trade, path, opts);
  const d = (path) => request(keys, data, path);
  return {
    account:    () => t('/v2/account'),
    clock:      () => t('/v2/clock'),
    positions:  () => t('/v2/positions'),
    openOrders: () => t('/v2/orders?status=open&limit=500'),
    recent:     () => t('/v2/orders?status=all&limit=25&direction=desc'),
    submit:     (order) => t('/v2/orders', { method: 'POST', body: order }),
    byClientId: (id) => t(`/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(id)}`),
    cancelAll:  () => t('/v2/orders', { method: 'DELETE' }),
    latest:     async (symbol) => (await d(`/v2/stocks/${symbol}/trades/latest?feed=iex`)).trade,
    async bars(symbol, days) {
      const start = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
      const out = [];
      let page = '';
      do {
        const r = await d(`/v2/stocks/${symbol}/bars?timeframe=1Day&start=${start}&limit=10000&feed=iex&adjustment=all${page}`);
        out.push(...(r.bars || []));
        page = r.next_page_token ? `&page_token=${encodeURIComponent(r.next_page_token)}` : '';
      } while (page && out.length < 5000);
      return out;
    },
  };
}

module.exports = { client };
