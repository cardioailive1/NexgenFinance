'use strict';
/**
 * Exchange state as JSON rows in SystemConfig. Every change runs in one database
 * transaction behind one advisory lock, so two orders can never spend the same funds.
 */
const prisma = require('../../config/prisma');
const config = require('../../config');

const LOCK = 724211;
const OPEN = 'predict:market:';
const DONE = 'predict:done:';
const ACCT = 'predict:acct:';
const SETTINGS = 'predict:settings';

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

const newAccount = (uid) => ({ uid, balance: config.predict.startingCredits * 100, granted: config.predict.startingCredits * 100, suspended: false, history: [] });
const account = async (db, uid) => (await read(db, ACCT + uid)) || newAccount(uid);
const saveAccount = (db, a, by) => write(db, ACCT + a.uid, a, by);
const market = async (db, id) => (await read(db, OPEN + id)) || read(db, DONE + id);
/** Every unsettled market. Orders left in a closed market are dropped. */
async function openMarkets(db) {
  const rows = await list(db, OPEN, 500);
  for (const m of rows) if (Date.parse(m.closesAt) <= Date.now()) m.orders = [];
  return rows;
}
const settledMarkets = (db) => list(db, DONE, 50);
const saveMarket = (db, m, by) => write(db, (m.status === 'settled' ? DONE : OPEN) + m.id, m, by);
const retire = (db, id) => db.systemConfig.delete({ where: { key: OPEN + id } });
const settings = async (db = prisma) => ({ halted: false, ...(await read(db, SETTINGS)) });
const saveSettings = (db, s, by) => write(db, SETTINGS, s, by);

module.exports = { LOCK, locked, account, saveAccount, market, openMarkets, settledMarkets, saveMarket, retire, settings, saveSettings, db: prisma };
