'use strict';
/**
 * NexGenPredict exchange rules (pure functions, money in whole cents).
 * A market is a yes/no question. A YES and a NO contract together are always worth 100 cents,
 * so every position is fully paid for. positions[uid] > 0 means YES, < 0 means NO.
 * Orders are stored by their YES price; a NO order at p is a YES ask at 100 - p.
 */
const LIMITS = { maxQty: 1000, maxPosition: 5000, maxOpenOrders: 50 };

class Rejected extends Error {}
const unitCost = (side, yesPrice) => (side === 'yes' ? yesPrice : 100 - yesPrice);
/**
 * Taker fee in cents: rate x contracts x P x (1-P), rounded up once per order. rate = bps / 10000.
 * fills = [[contracts, price in cents]]. Whole-number arithmetic, so no rounding drift.
 */
const takerFee = (fills, bps) => Math.ceil(fills.reduce((s, [qty, price]) => s + bps * qty * price * (100 - price), 0) / 1e6);

/** Cash that resting orders may still need. Contracts that close a position pay for themselves. */
function requirement(markets, uid) {
  let total = 0;
  for (const m of markets) {
    const pos = m.positions[uid] || 0;
    for (const side of ['yes', 'no']) {
      let closable = Math.max(0, side === 'yes' ? -pos : pos);
      const mine = m.orders.filter((o) => o.uid === uid && o.side === side)
        .map((o) => ({ qty: o.qty, cost: unitCost(side, o.px) })).sort((a, b) => a.cost - b.cost);
      for (const o of mine) {
        const covered = Math.min(o.qty, closable);
        closable -= covered;
        total += (o.qty - covered) * o.cost;
      }
    }
  }
  return total;
}
const available = (markets, account, uid) => account.balance - requirement(markets, uid);

function note(account, entry) {
  account.history.unshift(entry);
  account.history.length = Math.min(account.history.length, 200);
}

/** One side of a trade. A YES and NO held together are paid out at 100 cents at once. */
function fill(market, account, uid, side, cost, qty, at) {
  const pos = market.positions[uid] || 0;
  const netted = Math.min(qty, Math.max(0, side === 'yes' ? -pos : pos));
  account.balance += 100 * netted - cost * qty;
  const next = pos + (side === 'yes' ? qty : -qty);
  if (next) market.positions[uid] = next; else delete market.positions[uid];
  note(account, { at, type: 'trade', market: market.id, title: market.title, side, price: cost, qty });
}

const isOpen = (market, now) => market.status === 'open' && !market.halted && !market.proposal && Date.parse(market.closesAt) > now;

/**
 * Places a limit order. markets = every unsettled market (for the funds check),
 * accounts = { uid: account } covering this user and everyone resting in this market.
 */
function placeOrder({ markets, market, accounts, uid, side, price, qty, id, now, feeBps = 0 }) {
  if (!isOpen(market, now)) throw new Rejected('This market is closed');
  if (side !== 'yes' && side !== 'no') throw new Rejected('Choose Yes or No');
  if (!Number.isInteger(price) || price < 1 || price > 99) throw new Rejected('Price must be a whole number from 1 to 99 cents');
  if (!Number.isInteger(qty) || qty < 1 || qty > LIMITS.maxQty) throw new Rejected(`Contracts must be a whole number from 1 to ${LIMITS.maxQty}`);
  if (markets.reduce((n, m) => n + m.orders.filter((o) => o.uid === uid).length, 0) >= LIMITS.maxOpenOrders) throw new Rejected('Too many open orders. Cancel one first.');

  const sameSide = market.orders.filter((o) => o.uid === uid && o.side === side).reduce((n, o) => n + o.qty, 0);
  const signed = (side === 'yes' ? 1 : -1);
  if (signed * (market.positions[uid] || 0) + sameSide + qty > LIMITS.maxPosition) throw new Rejected(`A position is limited to ${LIMITS.maxPosition} contracts per market`);

  const px = side === 'yes' ? price : 100 - price;
  const order = { id, uid, side, px, qty, at: new Date(now).toISOString() };
  // Fee room for contracts that open a position and could fill now. Closing contracts pay their own fee.
  const holding = Math.max(0, -signed * (market.positions[uid] || 0));
  const opening = Math.max(0, qty - Math.max(0, holding - sameSide));
  const waiting = market.orders.filter((o) => o.side !== side && (side === 'yes' ? o.px <= px : o.px >= px)).reduce((n, o) => n + o.qty, 0);
  const feeRoom = takerFee([[Math.min(opening, waiting), Math.min(price, 50)]], feeBps);
  market.orders.push(order);
  if (available(markets, accounts[uid], uid) < feeRoom) {
    market.orders.pop();
    throw new Rejected('Not enough practice credits for this order');
  }
  market.orders.pop();

  // Price then time priority; the earlier order sets the price.
  const crosses = (o) => o.side !== side && (side === 'yes' ? o.px <= px : o.px >= px);
  const queue = market.orders.filter(crosses).sort((a, b) => (side === 'yes' ? a.px - b.px : b.px - a.px));
  let filled = 0; let stoppedOnOwn = false; const fills = []; // who traded with whom: records only, never published
  for (const maker of queue) {
    if (!order.qty) break;
    if (maker.uid === uid) { stoppedOnOwn = true; break; } // never trade with yourself
    const n = Math.min(order.qty, maker.qty);
    fill(market, accounts[maker.uid], maker.uid, maker.side, unitCost(maker.side, maker.px), n, order.at);
    fill(market, accounts[uid], uid, side, unitCost(side, maker.px), n, order.at);
    maker.qty -= n; order.qty -= n; filled += n;
    market.volume += n; market.last = maker.px;
    market.trades.unshift({ at: order.at, yesPrice: maker.px, qty: n, taker: side });
    fills.push({ maker: maker.uid, taker: uid, takerSide: side, yesPrice: maker.px, qty: n });
  }
  // Only the incoming order pays. Orders that were waiting in the book trade free.
  const fee = takerFee(fills.map((f) => [f.qty, unitCost(side, f.yesPrice)]), feeBps);
  if (fee) {
    accounts[uid].balance -= fee;
    note(accounts[uid], { at: order.at, type: 'fee', market: market.id, title: market.title, paid: fee });
  }
  market.orders = market.orders.filter((o) => o.qty > 0);
  market.trades.length = Math.min(market.trades.length, 50);
  const resting = stoppedOnOwn ? 0 : order.qty;
  if (resting) market.orders.push(order);
  return { id, filled, resting, cancelled: stoppedOnOwn ? order.qty : 0, fee, fills };
}

function cancelOrder(market, uid, orderId) {
  const i = market.orders.findIndex((o) => o.id === orderId && o.uid === uid);
  if (i < 0) throw new Rejected('Order not found (it may have already filled)');
  market.orders.splice(i, 1);
}

/** Pays out and closes a market. 'void' pays 50 cents to each contract on both sides. */
function settle(market, accounts, outcome, now) {
  if (market.status === 'settled') throw new Rejected('Already settled');
  if (!['yes', 'no', 'void'].includes(outcome)) throw new Rejected('Outcome must be yes, no or void');
  for (const [uid, pos] of Object.entries(market.positions)) {
    const paid = outcome === 'void' ? 50 * Math.abs(pos) : outcome === 'yes' ? 100 * Math.max(0, pos) : 100 * Math.max(0, -pos);
    accounts[uid].balance += paid;
    note(accounts[uid], { at: new Date(now).toISOString(), type: 'settlement', market: market.id, title: market.title, side: pos > 0 ? 'yes' : 'no', qty: Math.abs(pos), outcome, paid });
  }
  Object.assign(market, { status: 'settled', outcome, settledAt: new Date(now).toISOString(), orders: [], positions: {} });
}

/** Best prices and depth, without saying who is behind any order. */
function book(market) {
  const levels = (side) => {
    const by = new Map();
    for (const o of market.orders.filter((x) => x.side === side)) by.set(unitCost(side, o.px), (by.get(unitCost(side, o.px)) || 0) + o.qty);
    return [...by].map(([price, qty]) => ({ price, qty })).sort((a, b) => b.price - a.price);
  };
  return { yes: levels('yes'), no: levels('no') };
}

module.exports = { LIMITS, Rejected, placeOrder, cancelOrder, settle, requirement, available, book, isOpen, unitCost, takerFee };
