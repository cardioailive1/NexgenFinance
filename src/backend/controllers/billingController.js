'use strict';
const prisma = require('../config/prisma');
const config = require('../config');
const logger = require('../utils/logger');
const auditService = require('../services/auditService');
const billing = require('../services/billing/stripe');
const { siteFor } = require('../utils/site');
const { effectivePlan, month } = require('../services/billing/entitlements');
const { PLANS, SELLABLE } = require('../services/billing/plans');

const off = (res) => res.status(503).json({ error: 'Online payment is not open yet. Email support@corverxis.com.' });

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    logger.error('Billing request failed', { error: err.message, path: req.path });
    if (!res.headersSent) res.status(502).json({ error: 'The payment service did not respond. You have not been charged. Try again.' });
  }
};

const account = (req) => prisma.user.findUnique({ where: { id: req.user.id } });

const status = wrap(async (req, res) => {
  let user = await account(req);
  if (!user) return res.status(401).json({ error: 'Please sign in again.' });
  // Just back from Checkout: do not wait for the webhook.
  if (req.query.sync === '1' && config.billing.enabled && user.stripeCustomerId) user = (await billing.sync(user.stripeCustomerId)) || user;
  const plan = effectivePlan(user);
  const limit = config.billing.enabled ? PLANS[plan].monthlyReports : null;
  res.json({
    enabled: config.billing.enabled, plan, planName: PLANS[plan].name,
    used: limit && user.usageMonth === month() ? user.usageCount : 0, limit,
    status: user.subscriptionStatus || null, renewsAt: user.currentPeriodEnd || null, cancelAtPeriodEnd: Boolean(user.cancelAtPeriodEnd),
    canManage: config.billing.enabled && Boolean(user.stripeCustomerId),
  });
});

async function portalUrl(customerId, req) {
  return (await billing.stripe().billingPortal.sessions.create({ customer: customerId, return_url: `${siteFor(req)}/app?billing=return` })).url;
}

const checkout = wrap(async (req, res) => {
  if (!config.billing.enabled) return off(res);
  const plan = Object.hasOwn(SELLABLE, req.body.plan) ? SELLABLE[req.body.plan] : null;
  const interval = ['month', 'year'].includes(req.body.interval) ? req.body.interval : null;
  if (!plan || !interval) return res.status(400).json({ error: 'Choose a plan and monthly or yearly billing.' });
  const user = await account(req);
  if (!user) return res.status(401).json({ error: 'Please sign in again.' });
  if (user.plan === 'ENTERPRISE') return res.status(409).json({ error: 'Your Firm plan is managed by sales.' });

  const customer = await billing.customerFor(user);
  // Never sell a second subscription: plan changes go through the billing portal.
  const current = await billing.subscriptions(customer);
  if (current.some((s) => billing.LIVE.includes(s.status) || s.status === 'unpaid')) return res.json({ url: await portalUrl(customer, req), portal: true });

  const session = await billing.stripe().checkout.sessions.create({
    mode: 'subscription',
    customer,
    client_reference_id: user.id,
    line_items: [{ price: await billing.priceFor(plan, interval), quantity: 1 }],
    subscription_data: { metadata: { userId: user.id } },
    allow_promotion_codes: true, // for founding-customer discounts
    success_url: `${siteFor(req)}/app?billing=success`,
    cancel_url: `${siteFor(req)}/app?billing=cancelled`,
  });
  await auditService.log({
    userId: user.id, action: 'PLAN_UPGRADE', resource: 'billing:checkout', outcome: 'success',
    ipAddress: req.ip, requestId: req.requestId, details: { plan, interval },
  });
  res.json({ url: session.url });
});

const portal = wrap(async (req, res) => {
  if (!config.billing.enabled) return off(res);
  const user = await account(req);
  if (!user?.stripeCustomerId) return res.status(404).json({ error: 'You have no billing account yet.' });
  res.json({ url: await portalUrl(user.stripeCustomerId, req) });
});

const HANDLED = /^(checkout\.session\.(completed|async_payment_succeeded)|customer\.subscription\.|invoice\.(paid|payment_failed))/;

async function webhook(req, res) {
  if (!config.billing.enabled) return res.status(404).end();
  // Each Stripe endpoint has its own secret; several may be listed, separated by commas.
  let event;
  let failure = 'No signing secret';
  for (const secret of config.billing.webhookSecret.split(',').map((s) => s.trim()).filter(Boolean)) {
    try {
      event = billing.stripe().webhooks.constructEvent(req.rawBody, req.get('stripe-signature'), secret);
      break;
    } catch (err) {
      failure = err.message;
    }
  }
  if (!event) {
    logger.warn('Stripe webhook rejected', { error: failure });
    return res.status(400).json({ error: 'Bad signature' });
  }
  try {
    const customer = event.data?.object?.customer;
    if (HANDLED.test(event.type) && customer) await billing.sync(typeof customer === 'string' ? customer : customer.id);
    return res.json({ received: true });
  } catch (err) {
    logger.error('Stripe webhook failed', { type: event.type, error: err.message });
    return res.status(500).json({ error: 'Try again' }); // Stripe will resend
  }
}

module.exports = { status, checkout, portal, webhook };
