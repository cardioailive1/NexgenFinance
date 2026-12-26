'use strict';
/**
 * Exchange state as JSON rows in SystemConfig. Every change runs in one database
 * transaction behind one advisory lock, so two orders can never spend the same funds.
 */
const { randomUUID } = require('crypto');
const prisma = require('../../config/prisma');
const config = require('../../config');

const LOCK = 724211;
// Practice credits, simulated money and real money live under different keys and can never mix.
const PREFIX = { practice: 'predict', test: 'predictsim', live: 'predictlive' };
/** True for the full customer flow (identity, funds, approvals): test and live. */
const regulated = () => config.predict.mode === 'test' || config.predict.mode === 'live';
const key = (kind) => `${PREFIX[config.predict.mode] || 'predict'}:${kind}:`;

const read = async (db, key) => { const r = await db.systemConfig.findUnique({ where: { key } }); return r ? JSON.parse(r.value) : null; };
async function write(db, key, value, by) {
  const data = { value: JSON.stringify(value), updatedBy: by };
  await db.systemConfig.upsert({ where: { key }, update: data, create: { key, ...data } });
}
const list = async (db, prefix, take) => (await db.systemConfig.findMany({ where: { key: { startsWith: prefix } }, orderBy: { updatedAt: 'desc' }, take })).map((r) => JSON.parse(r.value));

/** Runs fn(db) alone: nothing else can change the exchange until it commits. */
const locked = (fn) => prisma.$transaction(async (db) => {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(724211)`;
  return fn(db);
}, { maxWait: 10000, timeout: 15000 });

// Test and live accounts start empty; practice accounts start with free credits.
const newAccount = (uid) => { const c = regulated() ? 0 : config.predict.startingCredits * 100; return { uid, balance: c, granted: c, suspended: false, history: [] }; };
const account = async (db, uid) => (await read(db, key('acct') + uid)) || newAccount(uid);
const saveAccount = (db, a, by) => write(db, key('acct') + a.uid, a, by);
const accounts = (db) => list(db, key('acct'));
const market = async (db, id) => (await read(db, key('market') + id)) || read(db, key('done') + id);
/** Every unsettled market. Orders left in a closed market are dropped. */
async function openMarkets(db) {
  const rows = await list(db, key('market'), 500);
  for (const m of rows) if (Date.parse(m.closesAt) <= Date.now()) m.orders = [];
  return rows;
}
const settledMarkets = (db) => list(db, key('done'), 50);
const allMarkets = async (db) => [...(await list(db, key('market'))), ...(await list(db, key('done')))];
const saveMarket = (db, m, by) => write(db, key(m.status === 'settled' ? 'done' : m.status === 'proposed' ? 'proposed' : 'market') + m.id, m, by);
const retire = (db, id, kind = 'market') => db.systemConfig.delete({ where: { key: key(kind) + id } });
const proposed = (db) => list(db, key('proposed'), 100);
const withdrawals = (db) => list(db, key('wd'));
const saveWithdrawal = (db, w, by) => write(db, key('wd') + w.id, w, by);
const totals = async (db) => ({ deposited: 0, withdrawn: 0, fees: 0, interest: 0, ...(await read(db, key('totals'))) });
const saveTotals = (db, t, by) => write(db, key('totals'), t, by);
const reviews = async (db) => (await read(db, key('reviews'))) || {};
const saveReviews = (db, r, by) => write(db, key('reviews'), r, by);
const apiClients = (db) => list(db, key('apikey'));
const apiClient = (db, hash) => read(db, key('apikey') + hash);
const saveApiClient = (db, c, by) => write(db, key('apikey') + c.hash, c, by);
const deposits = (db) => list(db, key('dep'));
const getDeposit = (db, id) => read(db, key('dep') + id);
const saveDeposit = (db, d, by) => write(db, key('dep') + d.id, d, by);
/** Books and records: append only. Nothing in the app edits or deletes these rows. */
const record = (db, type, data) => {
  const at = new Date().toISOString();
  return db.systemConfig.create({ data: { key: `${key('rec')}${at}:${randomUUID()}`, value: JSON.stringify({ ...data, type, at }), updatedBy: data.by || data.uid || null } });
};
const records = (db) => list(db, key('rec'));
const settings = async (db = prisma) => ({ halted: false, ...(await read(db, key('settings'))) });
const saveSettings = (db, s, by) => write(db, key('settings'), s, by);

module.exports = { LOCK, apiClients, apiClient, saveApiClient, regulated, deposits, getDeposit, saveDeposit, locked, account, saveAccount, accounts, market, openMarkets, settledMarkets, allMarkets, saveMarket, retire, proposed, withdrawals, saveWithdrawal, totals, saveTotals, reviews, saveReviews, record, records, settings, saveSettings, db: prisma };
