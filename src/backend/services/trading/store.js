'use strict';
/** Trading state, kept as JSON rows in SystemConfig. */
const prisma = require('../../config/prisma');

const parse = (row, fallback) => (row ? JSON.parse(row.value) : fallback);
const get = async (key, fallback) => parse(await prisma.systemConfig.findUnique({ where: { key } }), fallback);
async function put(key, value, by) {
  const data = { value: JSON.stringify(value), updatedBy: by };
  await prisma.systemConfig.upsert({ where: { key }, update: data, create: { key, ...data } });
}
async function list(prefix, take = 200) {
  const rows = await prisma.systemConfig.findMany({ where: { key: { startsWith: prefix } }, orderBy: { updatedAt: 'desc' }, take });
  return rows.map((r) => ({ key: r.key, ...JSON.parse(r.value) }));
}
/** Changes a row only if nobody else changed it first. */
async function swap(key, expected, next, by) {
  const r = await prisma.systemConfig.updateMany({ where: { key, value: JSON.stringify(expected) }, data: { value: JSON.stringify(next), updatedBy: by } });
  return r.count === 1;
}

module.exports = { get, put, list, swap };
