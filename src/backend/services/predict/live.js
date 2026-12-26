'use strict';
/**
 * Live mode: what must be true before real money can move, and the connection to the
 * payment and identity provider. The server cannot verify an approval; it records what you declare.
 */
const crypto = require('crypto');
const config = require('../../config');

const live = () => config.predict.mode === 'live';

/** Everything still missing. Money stays locked while this list is not empty. */
function missing() {
  const p = config.predict, l = p.live;
  return [
    !l.dcmApproval && 'PREDICT_DCM_APPROVAL: your CFTC contract market designation reference',
    !l.clearing && 'PREDICT_CLEARING_APPROVAL: your clearing organization registration or agreement',
    !l.legalSignoff && 'PREDICT_LEGAL_SIGNOFF: who signed off the launch and when',
    !/^https:\/\/|^http:\/\/127\.0\.0\.1[:/]/.test(l.providerUrl) && 'PREDICT_PROVIDER_URL: https address of the payment and identity provider connection',
    !l.providerKey && 'PREDICT_PROVIDER_KEY',
    l.webhookSecret.length < 32 && 'PREDICT_WEBHOOK_SECRET: at least 32 characters',
    !(l.disclosures.length && l.disclosureVersion) && 'PREDICT_DISCLOSURES and PREDICT_DISCLOSURES_VERSION: the risk text approved by counsel',
    !p.allowedStates.length && 'PREDICT_ALLOWED_STATES: states counsel has cleared',
    config.trading.adminEmails.length < 2 && 'TRADING_ADMIN_EMAILS: two different administrators',
  ].filter(Boolean);
}
const configured = () => live() && missing().length === 0;
/** New money and new orders also need two administrators to have switched the market on. */
const open = (settings) => configured() && settings.armed === true;

/** Calls the provider. The same reference is always sent as the idempotency key, so a retry cannot pay twice. */
async function provider(method, path, body) {
  const l = config.predict.live;
  const res = await fetch(l.providerUrl.replace(/\/$/, '') + path, {
    method,
    headers: { Authorization: `Bearer ${l.providerKey}`, 'Content-Type': 'application/json', ...(body?.reference && { 'Idempotency-Key': body.reference }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Provider answered ${res.status}`);
  return res.json();
}

/** Callbacks are signed: hex HMAC-SHA256 of "<unix seconds>.<raw body>", accepted for five minutes. */
function verifyWebhook(raw, timestamp, signature, now = Date.now()) {
  const secret = config.predict.live.webhookSecret;
  if (secret.length < 32 || !raw || !/^\d+$/.test(timestamp || '') || Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const want = crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest();
  const got = Buffer.from(String(signature || ''), 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

module.exports = { live, missing, configured, open, provider, verifyWebhook };
