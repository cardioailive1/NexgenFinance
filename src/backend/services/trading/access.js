'use strict';
/** Who may trade what, and in which environment. Everything is off unless switched on. */
const config = require('../../config');
const prisma = require('../../config/prisma');
const store = require('./store');
const { decrypt } = require('../encryptionService');

const SETTINGS = 'trading:settings';
const userKey = (id) => `trading:user:${id}`;
const DEFAULT_SETTINGS = { customersOn: false, liveOn: false, halted: false, ibkrOn: false, futuresOn: false, indexOptionsOn: false };
const settings = async () => ({ ...DEFAULT_SETTINGS, ...(await store.get(SETTINGS, {})) });
const record = (id) => store.get(userKey(id), {});

// Google only: other providers can report an email the person does not own.
const isAdmin = (user) => user.provider === 'google' && config.trading.adminEmails.includes(String(user.email).toLowerCase());

/** A customer's approval lapses after a year and only counts in an allowed jurisdiction. */
const eligible = (r) => r.approved === true && config.trading.jurisdictions.includes(r.jurisdiction) && Date.parse(r.expiresAt) > Date.now();

async function load(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;
  const [s, r] = await Promise.all([settings(), record(userId)]);
  const admin = isAdmin(user);
  const reviewed = !!config.trading.complianceApprovedBy;
  const customerSwitch = config.trading.customersEnabled && s.customersOn && reviewed;
  const allowed = config.trading.enabled && (admin || (customerSwitch && eligible(r)));

  const blockersSince = (firstPaperAt) => {
    const days = firstPaperAt ? (Date.now() - Date.parse(firstPaperAt)) / 864e5 : 0;
    return [
      !reviewed && 'No compliance sign-off is recorded on the server',
      !config.trading.liveEnabled && 'Live trading is off on the server',
      !s.liveOn && 'Live trading is switched off by the administrator',
      !admin && !r.liveApproved && 'Your account is not approved for live trading',
      days < config.trading.minPaperDays && `Live trading needs ${config.trading.minPaperDays} days of paper trading first`,
    ].filter(Boolean);
  };
  const liveBlockers = blockersSince(r.firstPaperOrderAt);

  const ibkr = config.ibkr.enabled && s.ibkrOn;
  const granted = (p) => admin || r.products?.[p] === true;
  const products = {
    etf: allowed && ibkr && granted('etf'),
    future: allowed && ibkr && config.ibkr.futures && s.futuresOn && granted('future'),
    index_option: allowed && ibkr && config.ibkr.indexOptions && s.indexOptionsOn && granted('index_option'),
  };
  return {
    user, record: r, settings: s, admin, allowed, products, ibkr, blockersSince,
    visible: config.trading.enabled && (admin || customerSwitch),
    halted: s.halted || r.halted === true,
    live: allowed && liveBlockers.length === 0,
    liveBlockers,
  };
}

/** Admins use keys from the server environment; customers use their own, stored encrypted. */
function brokerKeys(ctx, env) {
  if (ctx.admin) {
    const k = config.trading.adminKeys[env];
    return k.id && k.secret ? k : null;
  }
  const enc = ctx.record.keys?.[env];
  return enc ? JSON.parse(decrypt(enc)) : null;
}
function ibkrCreds(ctx, env) {
  if (!config.ibkr.consumerKey) return null;
  if (ctx.admin) {
    const k = config.ibkr.adminTokens[env];
    return k.token && k.secret ? k : null;
  }
  const enc = ctx.record.ibkr?.[env];
  return enc ? JSON.parse(decrypt(enc)) : null;
}

module.exports = { load, brokerKeys, ibkrCreds, isAdmin, settings, record, userKey, SETTINGS };
