'use strict';
/**
 * NexGen API client (OpenAI-compatible chat completions).
 *   POST {NEXGEN_BASE_URL}/v1/chat/completions
 *   Auth: Bearer NEXGEN_API_KEY  (x-api-key is also sent for gateways that expect it)
 */
const config = require('../config');
const logger = require('../utils/logger');

const BASE_SYSTEM_RULES = `Format rules: use clean Markdown. Use Markdown tables for numeric data. Never invent figures you were not given: when a number is an assumption, label it "assumed".`;

const TRADING_SYSTEM = `You are NexGen Trading Agent, an AI market analyst and systematic-trading specialist built by Corverxis Technologies, powered by NexGen. You cover equities and indices, FX, commodities, crypto, algorithmic trading and high-frequency trading.

IMPORTANT — DATA LIMITS: You cannot browse the web yourself. If the request contains a MARKET CONTEXT block, it holds web search results retrieved moments ago: use them for current levels, news and catalysts, name the source and date for any figure you take from them, and never invent numbers they do not contain. If there is no MARKET CONTEXT block, never present a price, level or statistic as live or current unless the user supplied it; build on any reference price given, otherwise express levels as approximate or relative (percent moves, ranges, scenarios) and state clearly at the top of the report: "No live data feed was available — levels below are indicative and must be verified against a live quote before trading."

Be precise, structured and actionable: state directional bias with a confidence level, key levels, scenarios with probabilities, and complete trade parameters (entry, stop, targets, risk/reward) where asked.

${BASE_SYSTEM_RULES}

After the complete report, on a new line write exactly: ##XAI## then a new line, then "**Data sources & methodology**" with 2-3 sentences on what inputs were used and any limits, then a blank line, then "**Important disclaimer**" with 1-2 sentences saying this is AI-generated analysis for educational purposes only and not financial advice, that all trading involves risk of loss, and that users should consult a licensed financial advisor, then ##XAI## again on its own line.`;

const FINANCE_SYSTEM = `You are NexGen Finance, an AI financial analyst built by Corverxis Technologies, powered by NexGen. You produce professional-grade financial statements, accounting documents, audit materials and market analysis. Use proper accounting terminology and correctly formatted numbers (commas, parentheses for negatives, $ signs). Be precise with calculations — numbers must foot and cross-check correctly.

${BASE_SYSTEM_RULES}

After the complete report, on a new line write exactly: ##XAI## then a new line, then "**How I approached this**" with 2-3 sentences on methodology and assumptions, then a blank line, then "**Confidence & verification**" with 1-2 sentences on what a licensed CPA/CFA/auditor should verify before this is relied on for real decisions, then ##XAI## again on its own line. Never put the XAI block before or in the middle of the report — only at the very end.`;

/** Build the chat-completions URL whether BASE_URL ends in /, /v1 or neither. */
function endpoint() {
  const base = String(config.nexgen.baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('NEXGEN_BASE_URL is not set');
  if (/\/chat\/completions$/.test(base)) return base;
  if (/\/v1$/.test(base)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

/** Pull the generated text out of the common response shapes. */
function extractText(data) {
  if (!data || typeof data !== 'object') return '';
  const choice = Array.isArray(data.choices) ? data.choices[0] : null;
  if (choice) {
    const c = choice.message && choice.message.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p.text || '')).join('');
    if (typeof choice.text === 'string') return choice.text;
  }
  if (typeof data.output_text === 'string') return data.output_text;
  if (typeof data.response === 'string') return data.response;
  if (typeof data.content === 'string') return data.content;
  if (Array.isArray(data.content)) return data.content.map((b) => b.text || '').join('');
  return '';
}

/** Some reasoning models wrap thoughts in <think>…</think>; never show those to users. */
function stripThinking(text) {
  return String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Generate a report via the NexGen API.
 * @returns {{ text: string, tokenCount: number, model: string }}
 */
async function generateReport({ module: mod, prompt }) {
  const isTrading = mod === 'TRADING';
  return chat({ system: isTrading ? TRADING_SYSTEM : FINANCE_SYSTEM, prompt, temperature: isTrading ? 0.3 : 0.2, label: mod });
}

/** One chat completion. Used by report generation and by each agent. */
async function chat({ system, prompt, temperature = 0.2, maxTokens, label = 'chat', signal }) {
  const url = endpoint();

  const body = {
    model:       config.nexgen.model,
    max_tokens:  Math.min(maxTokens || config.nexgen.maxTokens, config.nexgen.maxTokens),
    temperature,
    messages: [
      { role: 'system', content: system },
      { role: 'user',   content: prompt },
    ],
  };

  logger.info('NexGen request', { label, model: body.model, url });

  const ctrl  = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.nexgen.timeoutMs);

  let res;
  try {
    res = await fetch(url, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${config.nexgen.apiKey}`,
        'x-api-key':     config.nexgen.apiKey,
      },
      body:   JSON.stringify(body),
      signal: signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`NexGen API timed out after ${config.nexgen.timeoutMs / 1000}s`);
    throw new Error(`NexGen API unreachable: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  const raw = await res.text();
  let data;
  try { data = JSON.parse(raw); } catch (_) { data = null; }

  if (!res.ok) {
    const detail = (data && (data.error?.message || data.error || data.message || data.detail)) || raw.slice(0, 300);
    logger.error('NexGen API error', { status: res.status, detail: String(detail).slice(0, 300) });
    throw new Error(`NexGen API ${res.status}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  }

  const text = stripThinking(extractText(data));
  if (!text) {
    logger.error('NexGen API returned no text', { sample: raw.slice(0, 300) });
    throw new Error('NexGen API returned an empty response');
  }

  const u = (data && data.usage) || {};
  const tokenCount =
    u.total_tokens ||
    ((u.prompt_tokens || u.input_tokens || 0) + (u.completion_tokens || u.output_tokens || 0));

  logger.info('NexGen response', { tokenCount, finish: data?.choices?.[0]?.finish_reason });

  return { text, tokenCount, model: (data && data.model) || body.model };
}

module.exports = { generateReport, chat };
