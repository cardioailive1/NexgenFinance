'use strict';

/**
 * Brave Search grounding for the Trading Agent.
 * Builds up to two queries from the report input, fetches web + news results,
 * and returns a compact MARKET CONTEXT block. Fails soft: if the key is
 * missing or Brave errors, the report is generated without live context.
 */

const config = require('../config');
const logger = require('../utils/logger');

const WEB_URL  = 'https://api.search.brave.com/res/v1/web/search';
const NEWS_URL = 'https://api.search.brave.com/res/v1/news/search';
const GAP_MS   = 1100; // Brave free plan allows 1 request/second

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (t) => String(t || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function subjectFrom(input = {}) {
  const i = input || {};
  const commodity = i.commodity === 'Custom (specify below)' ? i.custom_commodity : i.commodity;
  return clean(i.symbol || i.pair || commodity || i.instrument || i.pair_or_basket || i.focus || '').slice(0, 80);
}

async function brave(url, q, count, signal) {
  const u = `${url}?q=${encodeURIComponent(q)}&count=${count}&freshness=pw&text_decorations=false`;
  const res = await fetch(u, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': config.brave.apiKey },
    signal,
  });
  if (!res.ok) throw new Error(`Brave ${res.status}`);
  const data = await res.json();
  return (data.news?.results || data.results || data.web?.results || []);
}

async function getMarketContext({ module: mod, inputData, includeMarket = false }) {
  const searchable = mod === 'TRADING' || (includeMarket && mod === 'MARKET');
  if (!searchable || !config.brave.apiKey) return '';
  const subject = subjectFrom(inputData);
  if (!subject) return '';

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.brave.timeoutMs);
  try {
    const web  = await brave(WEB_URL,  `${subject} price today technical levels`, 5, ctrl.signal);
    await sleep(GAP_MS);
    const news = await brave(NEWS_URL, `${subject} market news`, 5, ctrl.signal);

    const line = (r) => `- ${clean(r.title)} (${clean(r.meta_url?.hostname || r.source || r.profile?.name || 'web')}${r.age ? ', ' + clean(r.age) : ''}): ${clean(r.description).slice(0, 280)}`;
    const out = [
      `MARKET CONTEXT for "${subject}" (Brave web search, retrieved ${new Date().toISOString()}):`,
      'Price / technical results:', ...web.slice(0, 5).map(line),
      'Recent news:', ...news.slice(0, 5).map(line),
    ].join('\n');
    logger.info('Brave context built', { subject, web: web.length, news: news.length });
    return out;
  } catch (err) {
    logger.warn('Brave search failed; continuing without live context', { error: err.message });
    return '';
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { getMarketContext };
