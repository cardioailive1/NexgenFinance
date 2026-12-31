'use strict';
// Real Stripe SDK and signature check against a stand-in Stripe server; the database is in memory.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'x', JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), ENCRYPTION_KEY: '0'.repeat(64),
  NEXGEN_API_KEY: 'k', NEXGEN_BASE_URL: 'http://x', FRONTEND_URL: 'https://app.example',
  BILLING_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', TRADING_ADMIN_EMAILS: 'boss@x.co',
});

const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
const users = new Map();
const matches = (row, where) => Object.entries(where).every(([k, v]) => {
  if (k === 'OR') return v.some((w) => matches(row, w));
  if (v && typeof v === 'object') return ('lt' in v ? row[k] < v.lt : true) && ('gt' in v ? row[k] > v.gt : true) && ('not' in v ? row[k] !== v.not : true);
  return row[k] === v;
});
const apply = (row, data) => {
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && 'increment' in v) row[k] += v.increment;
    else if (v && typeof v === 'object' && 'decrement' in v) row[k] -= v.decrement;
    else row[k] = v;
  }
};
stub('../../src/backend/config/prisma', {
  user: {
    findUnique: async ({ where }) => (users.has(where.id) ? { ...users.get(where.id) } : null),
    findFirst: async ({ where }) => { const u = [...users.values()].find((r) => matches(r, where)); return u ? { ...u } : null; },
    update: async ({ where, data }) => { const u = users.get(where.id); apply(u, data); return { ...u }; },
    updateMany: async ({ where, data }) => { const rows = [...users.values()].filter((r) => matches(r, where)); rows.forEach((r) => apply(r, data)); return { count: rows.length }; },
  },
});
stub('../../src/backend/services/auditService', { log: async () => {} });
stub('../../src/backend/utils/logger', { info() {}, warn() {}, error() {}, debug() {} });
stub('../../src/backend/middleware/auth', { requireAuth: (req, _res, next) => { req.user = { id: req.get('x-user') }; next(); } });

const user = (id, extra = {}) => users.set(id, {
  id, email: `${id}@x.co`, name: id, plan: 'FREE', trialUsed: 0, trialMax: 10, usageMonth: null, usageCount: 0,
  stripeCustomerId: null, stripeSubscriptionId: null, subscriptionStatus: null, ...extra,
});

// ── Stand-in Stripe ──────────────────────────────────────────────────────────
const stripeData = { prices: [], products: new Set(), subs: [], sessions: [], customers: 0, down: false };
const fakeStripe = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://s');
    const form = Object.fromEntries(new URLSearchParams(body));
    const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    const list = (data) => send(200, { object: 'list', data, has_more: false });
    const p = url.pathname;
    if (stripeData.down) return send(400, { error: { type: 'invalid_request_error', message: 'down' } });
    if (p === '/v1/prices' && req.method === 'GET') return list(stripeData.prices.filter((x) => x.lookup_key === url.searchParams.get('lookup_keys[0]')));
    if (p === '/v1/prices') {
      const price = { id: `price_${stripeData.prices.length + 1}`, lookup_key: form.lookup_key, unit_amount: Number(form.unit_amount), currency: form.currency, interval: form['recurring[interval]'], metadata: { nx_plan: form['metadata[nx_plan]'] } };
      stripeData.prices.push(price);
      return send(200, price);
    }
    if (p.startsWith('/v1/prices/')) { const x = stripeData.prices.find((y) => y.id === p.split('/').pop()); return x ? send(200, x) : send(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'no' } }); }
    if (p.startsWith('/v1/products/')) return stripeData.products.has(p.split('/').pop()) ? send(200, { id: p.split('/').pop() }) : send(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'no' } });
    if (p === '/v1/products') { stripeData.products.add(form.id); return send(200, { id: form.id }); }
    if (p === '/v1/customers') { stripeData.customers += 1; return send(200, { id: `cus_${form['metadata[userId]']}` }); }
    if (p === '/v1/subscriptions') return list(stripeData.subs.filter((s) => s.customer === url.searchParams.get('customer')));
    if (p.startsWith('/v1/subscriptions/') && req.method === 'DELETE') { const s = stripeData.subs.find((x) => x.id === p.split('/').pop()); s.status = 'canceled'; return send(200, s); }
    if (p === '/v1/checkout/sessions') { stripeData.sessions.push(form); return send(200, { id: 'cs_1', url: 'https://checkout.stripe.example/s' }); }
    if (p === '/v1/billing_portal/sessions') return send(200, { url: 'https://billing.stripe.example/p' });
    return send(404, { error: { message: 'unknown' } });
  });
});

const config = require('../../src/backend/config');
const express = require('express');
const entitlements = require('../../src/backend/services/billing/entitlements');
const billing = require('../../src/backend/services/billing/stripe');
const Stripe = require('stripe');

const app = express();
app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use('/api/billing', require('../../src/backend/routes/billing'));
app.post('/trade', (req, _res, next) => { req.user = { id: req.get('x-user') }; next(); }, entitlements.requireTrading, (_req, res) => res.json({ ok: true }));
let server; let base;

test.before(async () => {
  await new Promise((r) => fakeStripe.listen(0, r));
  config.billing.apiHost = { host: '127.0.0.1', port: fakeStripe.address().port, protocol: 'http' };
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); fakeStripe.close(); });

const post = async (who, path, body, headers = { 'X-NX-Trade': '1' }) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': who, ...headers }, body: JSON.stringify(body || {}) });
  return { code: r.status, body: await r.json().catch(() => ({})) };
};
const event = async (customer, type = 'customer.subscription.updated', secret = 'whsec_test') => {
  const payload = JSON.stringify({ id: 'evt_1', type, data: { object: { customer } } });
  const header = new Stripe('sk_test_x').webhooks.generateTestHeaderString({ payload, secret });
  const r = await fetch(`${base}/api/billing/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': header }, body: payload });
  return r.status;
};
const sub = (id, customer, priceId, status = 'active') => ({
  id, customer, status, cancel_at_period_end: false,
  items: { data: [{ price: stripeData.prices.find((p) => p.id === priceId), current_period_end: 1800000000 }] },
});

test('without a subscription nothing is generated once payment is open', async () => {
  user('nosub', { trialUsed: 0 });
  for (const work of [{ module: 'AUDIT' }, { team: 'finance' }]) assert.strictEqual((await entitlements.reserve('nosub', work)).code, 'NO_PLAN');
  assert.strictEqual(users.get('nosub').trialUsed, 0);
});

test('while payment is off the old trial still holds, even with parallel requests', async () => {
  config.billing.requested = false;
  user('free', { trialUsed: 7 });
  const results = await Promise.all(Array.from({ length: 8 }, () => entitlements.reserve('free', { module: 'MARKET' })));
  assert.strictEqual(results.filter((r) => r.ok).length, 3);
  assert.strictEqual(users.get('free').trialUsed, 10);
  await results.find((r) => r.ok).refund();
  assert.strictEqual(users.get('free').trialUsed, 9);
  config.billing.requested = true;
});

test('Analyst covers the workspace and Finance agent, 50 a month', async () => {
  user('ana', { plan: 'STARTER' });
  assert.ok((await entitlements.reserve('ana', { module: 'AUDIT' })).ok);
  assert.ok((await entitlements.reserve('ana', { team: 'finance' })).ok);
  for (const work of [{ module: 'MARKET' }, { module: 'TRADING' }, { team: 'market' }, { team: 'trading' }]) {
    assert.strictEqual((await entitlements.reserve('ana', work)).code, 'PLAN_REQUIRED');
  }
  users.get('ana').usageCount = 49;
  const last = await Promise.all(Array.from({ length: 5 }, () => entitlements.reserve('ana', { module: 'AUDIT' })));
  assert.strictEqual(last.filter((r) => r.ok).length, 1);
  assert.strictEqual(users.get('ana').usageCount, 50);
  users.get('ana').usageMonth = '2000-01'; // a new month
  assert.ok((await entitlements.reserve('ana', { module: 'AUDIT' })).ok);
  assert.strictEqual(users.get('ana').usageCount, 1);
});

test('Pro has every agent and 300 a month; Firm and owners are not counted', async () => {
  user('pro', { plan: 'PRO', usageMonth: entitlements.month(), usageCount: 299 });
  assert.ok((await entitlements.reserve('pro', { team: 'trading' })).ok);
  assert.strictEqual((await entitlements.reserve('pro', { module: 'MARKET' })).code, 'MONTHLY_LIMIT');
  user('firm', { plan: 'ENTERPRISE', usageCount: 9999 });
  assert.ok((await entitlements.reserve('firm', { module: 'TRADING' })).ok);
  user('boss');
  assert.ok((await entitlements.reserve('boss', { module: 'TRADING' })).ok);
});

test('only Firm can open new trades', async () => {
  for (const [id, code] of [['pro', 402], ['ana', 402], ['free', 402], ['firm', 200], ['boss', 200]]) {
    assert.strictEqual((await post(id, '/trade')).code, code, id);
  }
});

test('checkout creates the price once and never a second subscription', async () => {
  user('ann');
  assert.strictEqual((await post('ann', '/api/billing/checkout', { plan: 'pro', interval: 'month' }, {})).code, 403);
  for (const bad of [{ plan: 'firm', interval: 'month' }, { plan: '__proto__', interval: 'month' }, { plan: 'pro', interval: 'week' }]) {
    assert.strictEqual((await post('ann', '/api/billing/checkout', bad)).code, 400);
  }
  const first = await post('ann', '/api/billing/checkout', { plan: 'pro', interval: 'month' });
  assert.strictEqual(first.body.url, 'https://checkout.stripe.example/s');
  await post('ann', '/api/billing/checkout', { plan: 'pro', interval: 'month' });
  assert.strictEqual(stripeData.prices.length, 1);
  assert.strictEqual(stripeData.prices[0].unit_amount, 19900);
  assert.strictEqual(stripeData.customers, 1);
  assert.strictEqual(stripeData.sessions[0]['line_items[0][price]'], 'price_1');
  assert.strictEqual(users.get('ann').plan, 'FREE', 'nothing is granted before Stripe confirms');
  stripeData.subs.push(sub('sub_1', 'cus_ann', 'price_1'));
  assert.ok((await post('ann', '/api/billing/checkout', { plan: 'analyst', interval: 'year' })).body.portal);
  assert.strictEqual(stripeData.sessions.length, 2);
});

test('the four prices match the plans', async () => {
  for (const plan of ['STARTER', 'PRO']) for (const interval of ['month', 'year']) await billing.priceFor(plan, interval);
  assert.deepStrictEqual(stripeData.prices.map((p) => p.unit_amount).sort((a, b) => a - b), [6900, 19900, 69000, 199000]);
});

test('a signed event grants, keeps through a failed payment, then removes the plan', async () => {
  assert.strictEqual(await event('cus_ann', 'customer.subscription.created', 'whsec_wrong'), 400);
  assert.strictEqual(users.get('ann').plan, 'FREE');
  assert.strictEqual(await event('cus_ann'), 200);
  assert.strictEqual(users.get('ann').plan, 'PRO');
  stripeData.subs[0].status = 'past_due';
  await event('cus_ann', 'invoice.payment_failed');
  assert.strictEqual(users.get('ann').plan, 'PRO');
  stripeData.subs[0].status = 'canceled';
  await event('cus_ann', 'customer.subscription.deleted');
  await event('cus_ann', 'customer.subscription.created'); // late and repeated events change nothing
  assert.strictEqual(users.get('ann').plan, 'FREE');
  assert.strictEqual(users.get('ann').stripeSubscriptionId, null);
});

test('an unpaid first attempt grants nothing and Firm set by hand is left alone', async () => {
  stripeData.subs.push(sub('sub_2', 'cus_ann', 'price_1', 'incomplete'));
  await event('cus_ann');
  assert.strictEqual(users.get('ann').plan, 'FREE');
  user('vip', { plan: 'ENTERPRISE', stripeCustomerId: 'cus_vip', stripeSubscriptionId: 'sub_old' });
  await event('cus_vip', 'customer.subscription.deleted');
  assert.strictEqual(users.get('vip').plan, 'ENTERPRISE');
});

test('cancelling everything stops billing, and a Stripe failure is reported', async () => {
  stripeData.subs.push(sub('sub_3', 'cus_ann', 'price_1'));
  await billing.cancelAll('cus_ann');
  assert.ok(stripeData.subs.filter((s) => s.customer === 'cus_ann').every((s) => s.status === 'canceled'));
  stripeData.down = true;
  assert.strictEqual(await event('cus_ann'), 500); // Stripe will retry
  assert.strictEqual((await post('ann', '/api/billing/portal')).code, 502);
  stripeData.down = false;
});

test('price IDs from the settings are used, checked, and mapped back to the plan', async () => {
  stripeData.prices.push({ id: 'price_mine', unit_amount: 6900, currency: 'usd', active: true, recurring: { interval: 'month' }, metadata: {} });
  stripeData.prices.push({ id: 'price_wrong', unit_amount: 100, currency: 'usd', active: true, recurring: { interval: 'month' }, metadata: {} });
  config.billing.priceIds.STARTER.month = 'price_mine';
  assert.strictEqual(await billing.priceFor('STARTER', 'month'), 'price_mine');
  config.billing.priceIds.PRO.month = 'price_wrong';
  await assert.rejects(billing.priceFor('PRO', 'month'), /must be active/);
  config.billing.priceIds.PRO.month = '';

  user('cy', { stripeCustomerId: 'cus_cy' });
  stripeData.subs.push(sub('sub_cy', 'cus_cy', 'price_mine'));
  await event('cus_cy');
  assert.strictEqual(users.get('cy').plan, 'STARTER');
  config.billing.priceIds.STARTER.month = 'price_new'; // ID replaced in the settings
  await event('cus_cy');
  assert.strictEqual(users.get('cy').plan, 'STARTER', 'a paying customer is never downgraded');
  config.billing.priceIds.STARTER.month = '';
});

test('two endpoints with their own secrets are both accepted', async () => {
  config.billing.webhookSecret = 'whsec_test, whsec_second';
  assert.strictEqual(await event('cus_ann'), 200);
  assert.strictEqual(await event('cus_ann', 'invoice.paid', 'whsec_second'), 200);
  assert.strictEqual(await event('cus_ann', 'invoice.paid', 'whsec_other'), 400);
  config.billing.webhookSecret = 'whsec_test';
});

test('with billing off nothing changes for paid accounts and payment is closed', async () => {
  config.billing.requested = false;
  user('old', { plan: 'PRO', usageCount: 9999 });
  assert.ok((await entitlements.reserve('old', { module: 'MARKET' })).ok);
  assert.strictEqual((await post('old', '/trade')).code, 200);
  assert.strictEqual((await post('old', '/api/billing/checkout', { plan: 'pro', interval: 'month' })).code, 503);
  config.billing.requested = true;
});
