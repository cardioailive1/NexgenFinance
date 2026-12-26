'use strict';
/** Who may trade, in which environment. Everything is off unless switched on. */
const config = require('../../config');
const prisma = require('../../config/prisma');
const store = require('./store');
const { decrypt } = require('../encryptionService');

const SETTINGS = 'trading:settings';
const userKey = (id) => `trading:user:${id}`;
const settings = () => store.get(SETTINGS, { customersOn: false, liveOn: false, halted: false });
const record = (id) => store.get(userKey(id), {});

// Google only: other providers can report an email the person does not own.
const isAdmin = (user) => user.provider === 'google' && config.trading.adminEmails.includes(String(user.email).toLowerCase());

async function load(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;
  const [s, r] = await Promise.all([settings(), record(userId)]);
  const admin = isAdmin(user);
  const customerSwitch = config.trading.customersEnabled && s.customersOn;
  const allowed = config.trading.enabled && (admin || (customerSwitch && r.approved === true));
  const paperDays = r.firstPaperOrderAt ? (Date.now() - Date.parse(r.firstPaperOrderAt)) / 864e5 : 0;
  const liveBlockers = [
    !config.trading.liveEnabled && 'Live trading is off on the server',
    !s.liveOn && 'Live trading is switched off by the administrator',
    !admin && !r.liveApproved && 'Your account is not approved for live trading',
    paperDays < config.trading.minPaperDays && `Live trading needs ${config.trading.minPaperDays} days of paper trading first`,
  ].filter(Boolean);
  return {
    user, record: r, settings: s, admin, allowed,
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

module.exports = { load, brokerKeys, isAdmin, settings, record, userKey, SETTINGS };
