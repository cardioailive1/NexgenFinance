'use strict';

/** Deterministic checks that back up the Quality Agent's judgement. */
const NUMBER = /-?\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\$?\d+(?:\.\d+)?/g;

const toNumber = (s) => Math.abs(parseFloat(String(s).replace(/[$,]/g, '')));

function missingSections(report, sections) {
  const headings = (report.match(/^#{1,4}\s+.+$/gm) || []).map((h) => h.toLowerCase());
  return sections.filter((s) => !headings.some((h) => h.includes(s.toLowerCase())));
}

/** Figures of 100 or more in the report that appear in no source or calculation. */
function untracedFigures(report, sources, calcs = []) {
  const known = (String(sources).match(NUMBER) || []).map(toNumber);
  for (const c of calcs) {
    if (c.value === undefined) continue;
    known.push(Math.abs(c.value), Math.abs(c.value * 100));
  }
  const close = (a, b) => Math.abs(a - b) <= Math.max(0.5, Math.abs(b) * 0.005);
  const seen = new Set();
  for (const raw of report.match(NUMBER) || []) {
    const n = toNumber(raw);
    const isYear = Number.isInteger(n) && n >= 1900 && n <= 2100 && !/[$,]/.test(raw);
    if (n < 100 || isYear) continue;
    if (!known.some((k) => close(n, k) || close(n * 1e3, k) || close(n * 1e6, k) || close(n * 1e9, k))) seen.add(raw);
  }
  return [...seen].slice(0, 15);
}

/** Reads the Quality Agent reply. Anything unreadable counts as not reviewed. */
function parseReview(text) {
  const match = String(text).match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const j = JSON.parse(match[0]);
      const verdict = String(j.verdict || '').toUpperCase();
      if (verdict === 'PASS' || verdict === 'REVISE') {
        const score = Number(j.score);
        return {
          verdict,
          score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null,
          issues: Array.isArray(j.issues) ? j.issues.map(String).slice(0, 8) : [],
        };
      }
    } catch (_) { /* fall through */ }
  }
  return { verdict: 'UNREVIEWED', score: null, issues: [] };
}

module.exports = { missingSections, untracedFigures, parseReview };
