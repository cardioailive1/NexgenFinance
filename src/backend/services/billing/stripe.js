'use strict';
const Stripe = require('stripe');
const prisma = require('../../config/prisma');
const config = require('../../config');
const logger = require('../../utils/logger');
const { PLANS, lookupKey } = require('./plans');

let client = null;
function stripe() {
  if (!client) client = new Stripe(config.billing.secretKey, { maxNetworkRetries: 2, ...config.billing.apiHost });
  return client;
}

// Stripe retries failed cards while a subscription is past_due, so access stays during that window.
const LIVE = ['active', 'trialing', 'past_due'];

/** The Stripe price for a plan, created the first time it is needed. */
async function priceFor(plan, interval) {
  const s = stripe();
  const key = lookupKey(plan, interval);
  const amount = PLANS[plan].prices[interval];

  const chosen = config.billing.priceIds[plan][interval].trim();
  if (chosen) {
    const price = await s.prices.retrieve(chosen);
    // Never charge something other than what the pricing screen shows.
    if (!price.active || price.currency !== 'usd' || price.unit_amount !== amount || price.recurring?.interval !== interval) {
      throw new Error(`Stripe price ${chosen} must be active, ${amount / 100} USD per ${interval}`);
    }
    return price.id;
  }
  const found = (await s.prices.list({ lookup_keys: [key], active: true, limit: 1 })).data[0];
  if (found && found.unit_amount === amount && found.currency === 'usd') return found.id;

  const productId = `nexgen_${PLANS[plan].name.toLowerCase()}`;
  try {
    await s.products.retrieve(productId);
  } catch (err) {
    if (err.code !== 'resource_missing') throw err;
    await s.products.create({ id: productId, name: `NexGen Finance ${PLANS[plan].name}` });
  }
  const price = await s.prices.create({
    product: productId, currency: 'usd', unit_amount: amount, recurring: { interval },
    lookup_key: key, transfer_lookup_key: true,
    metadata: { nx_plan: plan }, // survives price changes, which move the lookup key
  });
  return price.id;
}

/** Which plan a subscription's price belongs to. */
function planForPrice(price) {
  if (!price) return undefined;
  const set = Object.entries(config.billing.priceIds).find(([, ids]) => Object.values(ids).some((id) => id.trim() === price.id));
  return set ? set[0] : price.metadata?.nx_plan;
}

/** The Stripe customer for a user, remembered on the account. */
async function customerFor(user) {
  if (user.stripeCustomerId) return user.stripeCustomerId;
  const customer = await stripe().customers.create(
    { email: user.email, name: user.name || undefined, metadata: { userId: user.id } },
    { idempotencyKey: `nx-customer-${user.id}` },
  );
  await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customer.id } });
  return customer.id;
}

async function subscriptions(customerId) {
  return (await stripe().subscriptions.list({ customer: customerId, status: 'all', limit: 100 })).data;
}

/**
 * Make the account match what Stripe says now. Events can arrive late, twice or out of order,
 * so their contents are never applied directly.
 */
async function sync(customerId) {
  const user = await prisma.user.findFirst({ where: { stripeCustomerId: customerId } });
  if (!user) return null;
  const planOf = (s) => planForPrice(s.items.data[0]?.price);
  const paying = (await subscriptions(customerId)).filter((s) => LIVE.includes(s.status));
  const live = paying
    .filter((s) => PLANS[planOf(s)]?.prices)
    .sort((a, b) => PLANS[planOf(b)].prices.month - PLANS[planOf(a)].prices.month)[0];

  let data = null;
  if (live) {
    const end = live.items.data[0].current_period_end || live.current_period_end;
    data = {
      stripeSubscriptionId: live.id, subscriptionStatus: live.status,
      currentPeriodEnd: end ? new Date(end * 1000) : null, cancelAtPeriodEnd: Boolean(live.cancel_at_period_end || live.cancel_at),
      ...(user.plan === 'ENTERPRISE' ? {} : { plan: planOf(live) }), // Firm is set by hand
    };
  } else if (paying.length) {
    // Someone is paying for a price this app does not recognise (e.g. a replaced price ID): never downgrade them.
    logger.warn('Unrecognised Stripe price; plan left unchanged', { userId: user.id, price: paying[0].items.data[0]?.price?.id });
  } else if (user.stripeSubscriptionId) {
    // Only take away what Stripe gave.
    data = {
      stripeSubscriptionId: null, subscriptionStatus: 'canceled', currentPeriodEnd: null, cancelAtPeriodEnd: false,
      ...(user.plan === 'ENTERPRISE' ? {} : { plan: 'FREE' }),
    };
  }
  if (!data) return user;
  const updated = await prisma.user.update({ where: { id: user.id }, data });
  if (updated.plan !== user.plan) logger.info('Plan changed by Stripe', { userId: user.id, from: user.plan, to: updated.plan });
  return updated;
}

/** Stop billing at once, e.g. when the account is deleted. */
async function cancelAll(customerId) {
  for (const s of await subscriptions(customerId)) {
    if (!['canceled', 'incomplete_expired'].includes(s.status)) await stripe().subscriptions.cancel(s.id);
  }
}

module.exports = { stripe, priceFor, customerFor, subscriptions, sync, cancelAll, LIVE };
