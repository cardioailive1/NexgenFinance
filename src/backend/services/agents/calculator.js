'use strict';

/**
 * Calculator tool. A small recursive-descent parser (no eval) so that the
 * arithmetic in agent reports is done by code rather than by the model.
 */
const FUNCS = {
  sum: (a) => a.reduce((x, y) => x + y, 0),
  avg: (a) => a.reduce((x, y) => x + y, 0) / a.length,
  min: (a) => Math.min(...a),
  max: (a) => Math.max(...a),
  abs: (a) => Math.abs(a[0]),
};

function evaluate(expression, vars = new Map()) {
  const src = String(expression).replace(/(\d),(?=\d{3}(\D|$))/g, '$1').replace(/\$/g, '');
  if (src.length > 300) throw new Error('expression too long');
  const tokens = src.match(/\d+(\.\d+)?%?|[A-Za-z_]\w*|\S/g) || [];
  let i = 0;
  const peek = () => tokens[i];
  const take = (t) => { if (tokens[i] !== t) throw new Error(`expected ${t}`); i++; };

  function primary() {
    const t = tokens[i++];
    if (t === undefined) throw new Error('unexpected end');
    if (t === '(') { const v = expr(); take(')'); return v; }
    if (t === '-') return -power();
    if (t === '+') return power();
    if (/^\d/.test(t)) return t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t);
    if (Object.prototype.hasOwnProperty.call(FUNCS, t) && peek() === '(') {
      take('(');
      const args = [expr()];
      while (peek() === ',') { i++; args.push(expr()); }
      take(')');
      return FUNCS[t](args);
    }
    if (vars.has(t)) return vars.get(t);
    throw new Error(`unknown name ${t}`);
  }
  function power() { const b = primary(); if (peek() === '^') { i++; return b ** power(); } return b; }
  function term() {
    let v = power();
    while (peek() === '*' || peek() === '/') v = tokens[i++] === '*' ? v * power() : v / power();
    return v;
  }
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') v = tokens[i++] === '+' ? v + term() : v - term();
    return v;
  }

  const value = expr();
  if (i !== tokens.length) throw new Error(`unexpected ${tokens[i]}`);
  if (!Number.isFinite(value)) throw new Error('not a finite number');
  return value;
}

/** Runs every `CALC name = expression` line, in order. */
function runCalcs(text, limit = 30) {
  const vars = new Map();
  const results = [];
  for (const m of String(text).matchAll(/^\W*CALC\s+([A-Za-z_]\w*)\s*=\s*(.+?)\s*$/gm)) {
    if (results.length >= limit) break;
    const [, name, expression] = m;
    try {
      const value = Math.round(evaluate(expression, vars) * 1e6) / 1e6;
      vars.set(name, value);
      results.push({ name, expression, value });
    } catch (err) {
      results.push({ name, expression, error: err.message });
    }
  }
  return results;
}

module.exports = { evaluate, runCalcs };
