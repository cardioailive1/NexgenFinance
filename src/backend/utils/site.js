'use strict';
// The app can answer on more than one domain. Cookies belong to one domain, so sign-in and payment
// must come back to the address the visitor started on, and only to an address listed in the settings.
const config = require('../config');

const list = (value) => String(value || '').split(',').map((v) => v.trim()).filter(Boolean);
const hostOf = (url) => { try { return new URL(url).host.toLowerCase(); } catch { return ''; } };
const match = (urls, req) => urls.find((u) => hostOf(u) === String(req.get('host') || '').toLowerCase());

/** From a comma-separated setting, the callback on this request's domain; otherwise the first. */
const callbackFor = (setting, req) => match(list(setting), req) || list(setting)[0];

/** This request's site address, if it is one of ours; otherwise FRONTEND_URL. */
const siteFor = (req) => (match([config.frontend.url, ...config.cors.origins.map((o) => o.trim())], req) || config.frontend.url).replace(/\/$/, '');

module.exports = { callbackFor, siteFor, list };
