'use strict';
const test = require('node:test');
const assert = require('node:assert');

Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'x', JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), ENCRYPTION_KEY: '0'.repeat(64),
  NEXGEN_API_KEY: 'k', NEXGEN_BASE_URL: 'http://x', FRONTEND_URL: 'https://new.example', CORS_ORIGINS: 'https://new.example, https://old.example',
  GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's',
  GOOGLE_CALLBACK_URL: 'https://new.example/api/auth/google/callback, https://old.example/api/auth/google/callback',
});
const { callbackFor, siteFor } = require('../../src/backend/utils/site');
const config = require('../../src/backend/config');
const req = (host) => ({ get: () => host });

test('each domain gets its own callback and comes back to itself', () => {
  for (const host of ['new.example', 'old.example']) {
    assert.strictEqual(callbackFor(config.oauth.google.callbackUrl, req(host)), `https://${host}/api/auth/google/callback`);
    assert.strictEqual(siteFor(req(host)), `https://${host}`);
  }
});

test('an unknown Host header never chooses the destination', () => {
  assert.strictEqual(callbackFor(config.oauth.google.callbackUrl, req('evil.example')), 'https://new.example/api/auth/google/callback');
  assert.strictEqual(siteFor(req('evil.example')), 'https://new.example');
});
