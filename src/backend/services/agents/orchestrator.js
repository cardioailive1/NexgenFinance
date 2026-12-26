'use strict';

/**
 * Research → Analysis (with calculator tool) → Risk & Compliance → Action →
 * Quality, then at most one revision. Tools are called by this orchestrator,
 * not chosen freely by the model, so web queries never contain document text.
 */
const logger = require('../../utils/logger');
const nexgen = require('../nexgenService');
const search = require('../searchService');
const { TEAMS, system } = require('./definitions');
const { runCalcs } = require('./calculator');
const { missingSections, untracedFigures, parseReview } = require('./quality');

const metrics = { runs: 0, failed: 0, revisions: 0, tokens: 0, agents: {} };

function documentText(documents) {
  return documents.map((d, i) =>
    `<document index="${i + 1}" name="${d.name.replace(/["<>\r\n]/g, ' ')}">\n${d.text.replace(/<\/?document/gi, '< document')}\n</document>`,
  ).join('\n');
}

async function runPipeline({ teamId, subject, objective, documents = [], runId, onEvent = () => {}, signal }) {
  const team = TEAMS[teamId];
  if (!team) throw new Error('Unknown agent team');
  const started = Date.now();
  const trace = [];
  let tokens = 0;
  let model = '';
  metrics.runs++;

  async function step(id, label, fn) {
    if (signal?.aborted) throw new Error('Run cancelled');
    const t0 = Date.now();
    onEvent({ type: 'agent', id, label, status: 'running' });
    try {
      const out = await fn();
      const entry = { id, label, ms: Date.now() - t0, tokens: out.tokens || 0, note: out.note || '' };
      trace.push(entry);
      const m = (metrics.agents[id] ||= { calls: 0, errors: 0, totalMs: 0 });
      m.calls++; m.totalMs += entry.ms;
      logger.info('agent step', { runId, team: teamId, agent: id, ms: entry.ms, tokens: entry.tokens });
      onEvent({ type: 'agent', status: 'done', ...entry });
      return out.value;
    } catch (err) {
      const m = (metrics.agents[id] ||= { calls: 0, errors: 0, totalMs: 0 });
      m.calls++; m.errors++; m.totalMs += Date.now() - t0;
      logger.error('agent step failed', { runId, team: teamId, agent: id, error: err.message });
      onEvent({ type: 'agent', id, label, status: 'failed' });
      throw err;
    }
  }

  async function ask(job, prompt, maxTokens) {
    const r = await nexgen.chat({ system: system(team, job), prompt, maxTokens, label: `${teamId}:${job}`, signal });
    tokens += r.tokenCount; metrics.tokens += r.tokenCount; model = r.model;
    return r;
  }
  const llm = (id, label, prompt, maxTokens) => step(id, label, async () => {
    const r = await ask(label, prompt, maxTokens);
    return { value: r.text, tokens: r.tokenCount };
  });

  try {
    const task = `SUBJECT: ${subject}\nOBJECTIVE: ${objective}`;
    const docs = documents.length ? `ATTACHED COMPANY DOCUMENTS\n${documentText(documents)}` : 'No documents attached.';

    let market = '';
    const research = await step('research', 'Research Agent', async () => {
      if (team.webSearch) {
        market = await search.getMarketContext({ module: team.module, inputData: { focus: subject }, includeMarket: true });
      }
      const r = await ask('Research Agent',
        `${task}\n\n${docs}\n\n${market}\n\nList the facts and figures that matter for the objective, each with its source (document name, search result or user input). Then list what information is missing.`, 1600);
      const used = [documents.length && `${documents.length} document(s)`, market && 'web search'].filter(Boolean).join(' + ');
      return { value: r.text, tokens: r.tokenCount, note: used || 'user input only' };
    });

    const evidence = `${task}\n\nRESEARCH NOTES\n${research}`;
    let calcs = [];
    await step('calculator', 'Calculator Tool', async () => {
      const r = await ask('Analysis Agent',
        `${evidence}\n\nList only the calculations needed, one per line, as:\nCALC name = expression\nUse plain numbers, + - * / ^ ( ), sum(), avg(), and earlier names. No other text. If none are needed reply NONE.`, 700);
      calcs = runCalcs(r.text);
      const ok = calcs.filter((c) => c.value !== undefined).length;
      return { value: null, tokens: r.tokenCount, note: `${ok} calculation(s) computed` };
    });
    const calcBlock = calcs.filter((c) => c.value !== undefined)
      .map((c) => `${c.name} = ${c.expression} = ${c.value}`).join('\n') || 'none';

    const analysis = await llm('analysis', 'Analysis Agent',
      `${evidence}\n\nVERIFIED CALCULATIONS (use these values exactly)\n${calcBlock}\n\nWrite two sections: "## Key Findings" and "## Analysis". Use tables where they help.`);
    const risk = await llm('risk', 'Risk & Compliance Agent',
      `${evidence}\n\nANALYSIS\n${analysis}\n\nWrite one section "## Risks and Compliance": material risks with severity, data gaps, and relevant accounting, securities or regulatory considerations.`, 1400);
    const action = await llm('action', 'Action Agent',
      `${task}\n\nANALYSIS\n${analysis}\n\n${risk}\n\nWrite "## Executive Summary" (under 120 words) and "## Action Plan", a table of Priority, Action, Owner, Timeline, Success measure. These are recommendations for a person to approve; nothing is executed.`, 1400);

    const summary = action.split(/^(?=## Action Plan)/mi);
    const assemble = () => (summary.length > 1
      ? [summary[0], analysis, risk, summary.slice(1).join('')]
      : [action, analysis, risk]).map((s) => s.trim()).join('\n\n');
    let report = assemble();

    // Figures must trace to the user, documents, search results or the calculator.
    const sources = [subject, objective, market, ...documents.map((d) => d.text)].join('\n');
    const review = await step('quality', 'Quality Agent', async () => {
      const r = await ask('Quality Agent',
        `${task}\n\nRESEARCH NOTES\n${research}\n\nVERIFIED CALCULATIONS\n${calcBlock}\n\nDRAFT REPORT\n${report}\n\nCheck accuracy against the notes, internal consistency, unsupported claims and whether the objective is answered. Reply with JSON only: {"verdict":"PASS" or "REVISE","score":0-100,"issues":["..."]}`, 700);
      const value = parseReview(r.text);
      return { value, tokens: r.tokenCount, note: value.verdict };
    });

    let missing = missingSections(report, team.sections);
    let untraced = untracedFigures(report, sources, calcs);
    let revised = false;
    if (review.verdict === 'REVISE' || missing.length) {
      report = await llm('reviser', 'Reviser Agent',
        `${task}\n\nRESEARCH NOTES\n${research}\n\nVERIFIED CALCULATIONS\n${calcBlock}\n\nDRAFT REPORT\n${report}\n\nFix these issues and return the whole report with the headings ${team.sections.map((s) => `"## ${s}"`).join(', ')}:\n- ${[...review.issues, ...missing.map((s) => `Missing section: ${s}`)].join('\n- ')}`);
      revised = true; metrics.revisions++;
      missing = missingSections(report, team.sections);
      untraced = untracedFigures(report, sources, calcs);
    }

    const quality = { ...review, revised, missingSections: missing, untracedFigures: untraced };
    const notes = [
      review.verdict === 'UNREVIEWED' ? 'The automated quality review could not be read, so treat this report as unreviewed.'
        : `Quality Agent verdict on the draft: ${review.verdict}${review.score === null ? '' : ` (score ${review.score}/100)`}${revised ? '. The report was revised once and not re-scored.' : '.'}`,
      missing.length ? `Missing sections: ${missing.join(', ')}.` : '',
      untraced.length ? `Check these figures, which could not be traced to a source or calculation: ${untraced.join(', ')}.` : '',
      'AI-generated decision support. Not accounting, audit, legal or investment advice. Recommended actions need human approval.',
    ].filter(Boolean).join('\n');
    const output = `${report}\n\n##XAI##\n**Quality review**\n${notes}\n##XAI##`;

    logger.info('agent run complete', { runId, team: teamId, ms: Date.now() - started, tokens, verdict: review.verdict, revised });
    return { output, tokenCount: tokens, model, quality, trace, calcs };
  } catch (err) {
    metrics.failed++;
    throw err;
  }
}

module.exports = { runPipeline, metrics };
