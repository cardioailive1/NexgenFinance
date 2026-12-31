'use strict';
// Public contact form. Messages are emailed to the support address through Resend's HTTPS API
// (Render's free services block the usual mail ports). Nothing is reported as sent unless it was accepted.
const express = require('express');
const router = express.Router();
const config = require('../config');
const logger = require('../utils/logger');
const rateLimit = require('express-rate-limit');

const limiter = rateLimit({ windowMs: 60 * 60_000, max: 5, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many messages. Please try again in an hour.' } });

const clean = (v, max) => String(typeof v === 'string' ? v : '').trim().slice(0, max);
const oneLine = (v, max) => clean(v, max).replace(/[\r\n]+/g, ' ');
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

router.post('/', limiter, async (req, res) => {
  if (req.get('X-NX-Trade') !== '1') return res.status(403).json({ error: 'Request refused.' }); // blocks cross-site forms
  const b = req.body || {};
  if (clean(b.website, 10)) return res.json({ ok: true }); // hidden field: only bots fill it
  const name = oneLine(b.name, 100), email = oneLine(b.email, 200), company = oneLine(b.company, 150);
  const topic = oneLine(b.topic, 100) || 'Enquiry', message = clean(b.message, 4000);
  if (name.length < 2 || !EMAIL.test(email) || message.length < 10) {
    return res.status(400).json({ error: 'Add your name, a valid email and a message of at least 10 characters.' });
  }
  const { apiKey, to, from, apiUrl } = config.contact;
  const fallback = `The message could not be sent. Please email ${to} directly.`;
  if (!apiKey) { logger.error('Contact form: RESEND_API_KEY is not set'); return res.status(503).json({ error: fallback }); }
  try {
    const r = await fetch(apiUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: [to], reply_to: email, subject: `NexGen Finance: ${topic} (${name})`,
        text: `Name: ${name}\nEmail: ${email}\nCompany: ${company || '-'}\nAbout: ${topic}\n\n${message}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) { logger.error('Contact form: email refused', { status: r.status, detail: (await r.text()).slice(0, 300) }); return res.status(502).json({ error: fallback }); }
    return res.json({ ok: true });
  } catch (err) {
    logger.error('Contact form: email failed', { error: err.message });
    return res.status(502).json({ error: fallback });
  }
});

module.exports = router;
