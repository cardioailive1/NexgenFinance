'use strict';
const { body, validationResult } = require('express-validator');
const { v4: uuidv4 } = require('uuid');
const { runPipeline, metrics } = require('../services/agents/orchestrator');
const { TEAMS } = require('../services/agents/definitions');
const { saveReport, MAX_DOC_CHARS } = require('./reportController');
const prisma = require('../config/prisma');
const auditService = require('../services/auditService');
const logger = require('../utils/logger');

const active = new Set(); // one run per user at a time (single instance)

const runValidation = [
  body('team').isIn(Object.keys(TEAMS)),
  body('subject').isString().trim().isLength({ min: 2, max: 120 }),
  body('objective').isString().trim().isLength({ min: 10, max: 2000 }),
  body('documents').optional().isArray({ max: 5 }),
  body('documents.*.name').isString().isLength({ min: 1, max: 200 }),
  body('documents.*.text').isString().isLength({ min: 1, max: MAX_DOC_CHARS }),
  body('documents').optional().custom((docs) =>
    docs.reduce((n, d) => n + String(d?.text || '').length, 0) <= MAX_DOC_CHARS
  ).withMessage('Attached documents are too large'),
];

/**
 * POST /api/agents/run — streams one JSON event per line.
 */
async function run(req, res) {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Check the subject, objective and attachments.' });
  const userId = req.user.id;
  if (active.has(userId)) return res.status(409).json({ error: 'An agent run is already in progress.' });
  active.add(userId);

  const { team, subject, objective, documents = [] } = req.body;
  const runId = uuidv4();
  let charged = false;
  let timer;
  const abort = new AbortController();

  try {
    // A run makes several model calls, so take the credit up front, from the
    // database rather than the token, and give it back if the run fails.
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(401).json({ error: 'Please sign in again.' });
    if (user.plan === 'FREE') {
      const taken = await prisma.user.updateMany({
        where: { id: userId, trialUsed: { lt: user.trialMax } },
        data: { trialUsed: { increment: 1 } },
      });
      if (!taken.count) return res.status(402).json({ error: 'Trial limit reached', code: 'TRIAL_EXHAUSTED' });
      charged = true;
    }

    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    const send = (event) => { if (!res.writableEnded) { res.write(`${JSON.stringify(event)}\n`); res.flush?.(); } };
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    timer = setInterval(() => send({ type: 'ping' }), 15000);

    const result = await runPipeline({ teamId: team, subject, objective, documents, runId, onEvent: send, signal: abort.signal });

    const report = await saveReport({
      userId,
      module: TEAMS[team].module,
      reportType: `agent_${team}`,
      title: `${TEAMS[team].name}: ${subject}`,
      inputData: { subject, objective, documents: documents.map((d) => d.name), runId },
      text: result.output,
      tokenCount: result.tokenCount,
      model: result.model,
    });
    charged = false;

    await auditService.log({
      userId, action: 'REPORT_GENERATE', resource: `report:${report.id}`, outcome: 'success',
      ipAddress: req.ip, userAgent: req.headers['user-agent'], requestId: req.requestId,
      details: { runId, team, tokenCount: result.tokenCount, verdict: result.quality.verdict },
    });

    send({
      type: 'result', runId, output: result.output, quality: result.quality,
      trialsRemaining: user.plan === 'FREE' ? Math.max(0, user.trialMax - user.trialUsed - 1) : null,
    });
    res.end();
  } catch (err) {
    logger.error('Agent run failed', { runId, userId, team, error: err.message });
    const message = 'The agent run failed. No report credit was used.';
    if (!res.headersSent) res.status(500).json({ error: message });
    else if (!res.writableEnded) res.end(`${JSON.stringify({ type: 'error', error: message })}\n`);
  } finally {
    clearInterval(timer);
    active.delete(userId);
    if (charged) {
      await prisma.user.update({ where: { id: userId }, data: { trialUsed: { decrement: 1 } } })
        .catch((e) => logger.error('Credit refund failed', { runId, userId, error: e.message }));
    }
  }
}

/** GET /api/agents/metrics — admins only. Counters reset on restart. */
async function getMetrics(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, select: { role: true } }).catch(() => null);
  if (!['ADMIN', 'SUPER_ADMIN'].includes(user?.role)) return res.status(403).json({ error: 'Admin only' });
  res.json(metrics);
}

module.exports = { run, runValidation, getMetrics };
