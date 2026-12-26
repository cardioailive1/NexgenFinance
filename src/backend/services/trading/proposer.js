'use strict';
/** Asks NexGen for an order idea. The idea is only a proposal: risk.js and a person decide. */
const nexgen = require('../nexgenService');

const SYSTEM = `You are the trade proposal agent. Using only the data given, propose at most one long-only limit order.
You may answer "hold". Never invent prices. Reply with JSON only:
{"action":"buy"|"sell"|"hold","qty":<whole number>,"limitPrice":<number>,"rationale":"<under 60 words>"}`;

async function propose({ symbol, indicators, price, position, limits }) {
  const prompt = JSON.stringify({ symbol, lastTrade: price, dailyIndicators: indicators, sharesHeld: position, maxOrderUsd: limits.maxOrderUsd, maxPositionUsd: limits.maxPositionUsd });
  const { text } = await nexgen.chat({ system: SYSTEM, prompt, temperature: 0.1, maxTokens: 500, label: 'trade-proposal' });
  let j;
  try { j = JSON.parse(text.match(/\{[\s\S]*\}/)[0]); } catch (_) { throw new Error('The agent did not return a readable proposal'); }
  const action = String(j.action).toLowerCase();
  const rationale = String(j.rationale || '').slice(0, 500);
  if (action === 'hold') return { action, rationale };
  if (!['buy', 'sell'].includes(action) || !Number.isInteger(j.qty) || j.qty < 1 || !(Number(j.limitPrice) > 0)) {
    throw new Error('The agent returned an invalid order');
  }
  return { action, rationale, qty: j.qty, limitPrice: Math.round(Number(j.limitPrice) * 100) / 100 };
}

module.exports = { propose };
