'use strict';
/** IBKR Web API client. `creds` = { token, secret }, `env` = 'paper' | 'live'. */
const config = require('../../../config');
const oauth = require('./oauth');

const sessions = new Map(); // token -> Promise<{ key, expires, accounts }>
const DONE = ['Filled', 'Cancelled', 'Inactive', 'ApiCancelled'];

function client(creds, env) {
  async function raw(key, method, path, { query = {}, body } = {}) {
    const url = config.ibkr.baseUrl + path;
    const qs = new URLSearchParams(query).toString();
    const res = await fetch(qs ? `${url}?${qs}` : url, {
      method,
      headers: { Authorization: oauth.sign(method, url, query, creds.token, key), 'User-Agent': 'NexGenFinance/1.0', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(`Broker ${res.status}: ${String(data?.error || 'request failed').slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function open() {
    const lst = await oauth.liveSessionToken(creds);
    await raw(lst.key, 'POST', '/iserver/auth/ssodh/init', { body: { publish: true, compete: true } });
    const list = (await raw(lst.key, 'GET', '/iserver/accounts')).accounts || [];
    return { ...lst, accounts: list };
  }
  async function session() {
    let s = await sessions.get(creds.token)?.catch(() => null);
    if (!s || !(s.expires - Date.now() > 60000)) {
      const p = open();
      sessions.set(creds.token, p);
      s = await p;
    }
    return s;
  }
  async function request(method, path, opts) {
    const s = await session();
    try {
      return await raw(s.key, method, path, opts);
    } catch (err) {
      if (err.status === 401) sessions.delete(creds.token);
      throw err;
    }
  }
  const get = (path, query) => request('GET', path, { query });

  /** IBKR paper account numbers start with D. A mismatch with the chosen mode is refused. */
  async function accountId() {
    const id = (await session()).accounts.find((a) => (env === 'paper') === /^D/.test(a));
    if (!id) throw new Error(`Broker login has no ${env} account. ${env === 'paper' ? 'Use your IBKR paper username.' : 'Use your live username.'}`);
    return id;
  }

  async function account() {
    const id = await accountId();
    await get('/portfolio/accounts');
    const [summary, pnl] = await Promise.all([get(`/portfolio/${id}/summary`), get('/iserver/account/pnl/partitioned')]);
    const n = (k) => Number(summary?.[k]?.amount ?? NaN);
    return { id, equity: n('netliquidation'), availableFunds: n('availablefunds'), dailyPnl: Number(pnl?.upnl?.[`${id}.Core`]?.dpl ?? NaN) };
  }

  async function positions() {
    const id = await accountId();
    await get('/portfolio/accounts');
    const out = [];
    for (let page = 0; page < 10; page++) {
      const rows = await get(`/portfolio/${id}/positions/${page}`);
      if (!Array.isArray(rows)) throw new Error('Broker positions are unavailable');
      out.push(...rows);
      if (rows.length < 100) break;
    }
    return out.filter((p) => Number(p.position) !== 0).map((p) => ({
      conid: Number(p.conid), qty: Number(p.position), value: Number(p.mktValue), pl: Number(p.unrealizedPnl),
      type: p.assetClass, root: String(p.ticker || p.contractDesc || '').trim().split(/\s+/)[0], label: p.contractDesc,
    }));
  }

  async function orders() {
    await get('/iserver/account/orders', { force: 'true' }); // clears the cache; the next call has the data
    const r = await get('/iserver/account/orders');
    if (!Array.isArray(r?.orders)) throw new Error('Broker orders are unavailable');
    const id = await accountId();
    return r.orders.filter((o) => !o.acct || o.acct === id).map((o) => ({
      orderId: o.orderId, conid: Number(o.conid), side: String(o.side).toUpperCase().startsWith('S') ? 'sell' : 'buy',
      remaining: Number(o.remainingQuantity), price: Number(o.price), root: String(o.ticker || ''), type: o.secType,
      status: o.status, ref: o.order_ref, open: !DONE.includes(o.status),
    }));
  }

  async function quote(conid) {
    const query = { conids: String(conid), fields: '31,84,86,6509' };
    await get('/iserver/marketdata/snapshot', query); // first call only subscribes
    const [row] = await get('/iserver/marketdata/snapshot', query);
    const n = (v) => (/^-?[\d,.]+$/.test(String(v)) ? Number(String(v).replace(/,/g, '')) : NaN); // "C123" = prior close, "H" = halted
    return { last: n(row?.['31']), bid: n(row?.['84']), ask: n(row?.['86']), realtime: String(row?.['6509'] || '').startsWith('R') };
  }

  const orderBody = (o) => ({ orders: [{
    acctId: o.account, conid: o.conid, orderType: 'LMT', side: o.side.toUpperCase(), tif: 'DAY', price: o.limitPrice, quantity: o.qty, cOID: o.id,
    // Exchange order tagging: a person approved this order, and this is who.
    ...(o.product === 'etf' ? {} : { manualIndicator: true, extOperator: o.operator }),
  }] });

  return {
    accountId, account, positions, orders, quote,
    forget: () => sessions.delete(creds.token), // a new sign-in must not reuse the old account list
    search: (symbol, secType) => get('/iserver/secdef/search', { symbol, secType }),
    futures: async (root) => (await get('/trsrv/futures', { symbols: root }))?.[root] || [],
    strikes: (conid, month) => get('/iserver/secdef/strikes', { conid: String(conid), sectype: 'OPT', month, exchange: 'SMART' }),
    optionInfo: (conid, month, strike, right) => get('/iserver/secdef/info', { conid: String(conid), sectype: 'OPT', month, strike: String(strike), right, exchange: 'SMART' }),
    preview: async (o) => request('POST', `/iserver/account/${o.account}/orders/whatif`, { body: orderBody(o) }),
    submit: (o) => request('POST', `/iserver/account/${o.account}/orders`, { body: orderBody(o) }),
    reply: (replyId, confirmed) => request('POST', `/iserver/reply/${encodeURIComponent(replyId)}`, { body: { confirmed } }),
    async cancelAll(operator) {
      const id = await accountId();
      for (const o of (await orders()).filter((x) => x.open)) {
        await request('DELETE', `/iserver/account/${id}/order/${o.orderId}`, { query: o.type === 'STK' ? {} : { manualIndicator: 'true', extOperator: operator } });
      }
    },
  };
}

module.exports = { client };
