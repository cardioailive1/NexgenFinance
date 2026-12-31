'use strict';
// Plan limits. Always read from the database: the sign-in token can be minutes out of date.
const prisma = require('../../config/prisma');
const config = require('../../config');
const logger = require('../../utils/logger');
const { PLANS } = require('./plans');

/** Plan in force. Owner and complimentary emails get everything. */
function effectivePlan(user) {
  const email = String(user.email || '').toLowerCase();
  if (config.billing.enabled && (config.billing.compEmails.includes(email) || config.trading.adminEmails.includes(email))) return 'ENTERPRISE';
  return user.plan;
}

const month = (now = new Date()) => now.toISOString().slice(0, 7);

const refuse = (status, code, error) => ({ ok: false, status, code, error });

/**
 * Check the plan covers this work and take one report credit, atomically.
 * Returns { ok, user, plan, trialsRemaining, refund() }.
 */
async function reserve(userId, { module: mod, team } = {}) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return refuse(401, 'NO_USER', 'Please sign in again.');
  const plan = effectivePlan(user);
  const rules = PLANS[plan];
  const done = (extra, refund) => ({ ok: true, user, plan, trialsRemaining: null, ...extra, refund: refund || (async () => {}) });
  const undo = (args) => async () => {
    await prisma.user.updateMany(args).catch((e) => logger.error('Credit refund failed', { userId, error: e.message }));
  };

  // There is no free plan. FREE means "no subscription"; the old trial only applies while
  // payment is switched off, so that nobody is locked out with no way to pay.
  if (plan === 'FREE' && config.billing.enabled) return refuse(402, 'NO_PLAN', 'Choose a plan to generate reports.');
  if (plan === 'FREE') {
    const taken = await prisma.user.updateMany({ where: { id: userId, trialUsed: { lt: user.trialMax } }, data: { trialUsed: { increment: 1 } } });
    if (!taken.count) return refuse(402, 'TRIAL_EXHAUSTED', 'You have used your included reports.');
    return done({ trialsRemaining: Math.max(0, user.trialMax - user.trialUsed - 1) }, undo({ where: { id: userId }, data: { trialUsed: { decrement: 1 } } }));
  }

  if (!config.billing.enabled) return done(); // until billing is switched on, paid accounts are unlimited

  const covered = team ? !rules.teams || rules.teams.includes(team) : !rules.modules || rules.modules.includes(mod);
  if (!covered) return refuse(402, 'PLAN_REQUIRED', `This is not in the ${rules.name} plan. Upgrade to Desk to use it.`);
  if (!rules.monthlyReports) return done();

  const now = month();
  // A new month starts the count again. Both updates are conditional, so parallel requests cannot overshoot.
  await prisma.user.updateMany({ where: { id: userId, OR: [{ usageMonth: null }, { usageMonth: { not: now } }] }, data: { usageMonth: now, usageCount: 0 } });
  const taken = await prisma.user.updateMany({ where: { id: userId, usageMonth: now, usageCount: { lt: rules.monthlyReports } }, data: { usageCount: { increment: 1 } } });
  if (!taken.count) return refuse(402, 'MONTHLY_LIMIT', `You have used all ${rules.monthlyReports} reports in your ${rules.name} plan this month.`);
  return done({}, undo({ where: { id: userId, usageMonth: now, usageCount: { gt: 0 } }, data: { usageCount: { decrement: 1 } } }));
}

/** For routes that take on new trading risk. Never put it on cancel, withdraw, halt or disconnect. */
async function requireTrading(req, res, next) {
  if (!config.billing.enabled) return next();
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(401).json({ error: 'Please sign in again.' });
    if (!PLANS[effectivePlan(user)].trading) return res.status(402).json({ error: 'Trading is part of the Firm plan. Contact sales to add it.', code: 'PLAN_REQUIRED' });
    return next();
  } catch (err) {
    logger.error('Plan check failed', { error: err.message });
    return res.status(500).json({ error: 'Could not check your plan. Nothing was changed.' });
  }
}

module.exports = { reserve, requireTrading, effectivePlan, month };
