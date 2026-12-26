'use strict';
/** IBKR Web API OAuth 1.0a: RSA-SHA256 for token calls, Diffie-Hellman live session token, HMAC-SHA256 after. */
const crypto = require('crypto');
const config = require('../../../config');

const enc = (v) => encodeURIComponent(String(v)).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const baseString = (method, url, params) =>
  `${method}&${enc(url)}&${enc(Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&'))}`;
const header = (params) =>
  `OAuth realm="${config.ibkr.realm}", ` + Object.keys(params).sort().map((k) => `${k}="${enc(params[k])}"`).join(', ');
const common = (method, extra) => ({
  oauth_consumer_key: config.ibkr.consumerKey,
  oauth_nonce: crypto.randomBytes(16).toString('hex'),
  oauth_signature_method: method,
  oauth_timestamp: String(Math.floor(Date.now() / 1000)),
  ...extra,
});

function rsaHeader(method, url, extra, prepend = '') {
  const params = common('RSA-SHA256', extra);
  params.oauth_signature = crypto.sign('RSA-SHA256', Buffer.from(prepend + baseString(method, url, params)), config.ibkr.signatureKey).toString('base64');
  return header(params);
}

/**
 * Decrypts the access token secret. Current Node refuses PKCS#1 v1.5 private
 * decryption, so decrypt raw and strip the padding here. The input is our own
 * stored secret, never something a caller can choose.
 */
function decryptSecret(secretB64) {
  const raw = crypto.privateDecrypt({ key: config.ibkr.encryptionKey, padding: crypto.constants.RSA_NO_PADDING }, Buffer.from(secretB64, 'base64'));
  const end = raw.indexOf(0, 2);
  if (raw[0] !== 0 || raw[1] !== 2 || end < 10) throw new Error('Broker token could not be decrypted');
  return raw.subarray(end + 1);
}

function modPow(base, exp, mod) {
  let r = 1n;
  for (let b = base % mod, e = exp; e > 0n; e >>= 1n, b = (b * b) % mod) if (e & 1n) r = (r * b) % mod;
  return r;
}
/** Same bytes as Java's BigInteger.toByteArray(), which IBKR uses as the HMAC key. */
function javaBytes(n) {
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  if (parseInt(hex.slice(0, 2), 16) >= 0x80) hex = '00' + hex;
  return Buffer.from(hex, 'hex');
}

async function call(url, authorization) {
  const res = await fetch(url, { method: 'POST', headers: { Authorization: authorization, 'User-Agent': 'NexGenFinance/1.0' }, signal: AbortSignal.timeout(15000) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const err = new Error(`Broker ${res.status}: sign-in with Interactive Brokers failed`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function requestToken() {
  const url = `${config.ibkr.baseUrl}/oauth/request_token`;
  return (await call(url, rsaHeader('POST', url, { oauth_callback: config.ibkr.callbackUrl || 'oob' }))).oauth_token;
}
const authorizeUrl = (token) => `${config.ibkr.authorizeUrl}?oauth_token=${enc(token)}`;

async function accessToken(token, verifier) {
  const url = `${config.ibkr.baseUrl}/oauth/access_token`;
  const r = await call(url, rsaHeader('POST', url, { oauth_token: token, oauth_verifier: verifier }));
  return { token: r.oauth_token, secret: r.oauth_token_secret };
}

async function liveSessionToken({ token, secret }) {
  const url = `${config.ibkr.baseUrl}/oauth/live_session_token`;
  const prime = BigInt('0x' + config.ibkr.dhPrime.replace(/[^0-9a-fA-F]/g, ''));
  const a = BigInt('0x' + crypto.randomBytes(32).toString('hex'));
  const prepend = decryptSecret(secret);
  const r = await call(url, rsaHeader('POST', url, { oauth_token: token, diffie_hellman_challenge: modPow(2n, a, prime).toString(16) }, prepend.toString('hex')));
  const k = modPow(BigInt('0x' + r.diffie_hellman_response), a, prime);
  const lst = crypto.createHmac('sha1', javaBytes(k)).update(prepend).digest();
  if (crypto.createHmac('sha1', lst).update(config.ibkr.consumerKey).digest('hex') !== r.live_session_token_signature) {
    throw new Error('Broker session token failed verification');
  }
  return { key: lst, expires: r.live_session_token_expiration };
}

/** Header for an authenticated request. Query parameters are signed, not part of the signed URL. */
function sign(method, url, query, token, key) {
  const params = common('HMAC-SHA256', { oauth_token: token });
  params.oauth_signature = crypto.createHmac('sha256', key).update(baseString(method, url, { ...params, ...query })).digest('base64');
  return header(params);
}

module.exports = { requestToken, authorizeUrl, accessToken, liveSessionToken, sign, baseString, decryptSecret, javaBytes, modPow };
