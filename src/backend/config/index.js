'use strict';
require('dotenv').config();

/**
 * Central config with environment validation.
 * Throws on startup if required vars are missing.
 */

const required = (key) => {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
};

const optional = (key, def = '') => process.env[key] ?? def;

const config = {
  env:  optional('NODE_ENV', 'development'),
  port: parseInt(optional('PORT', '10000'), 10),

  // Database
  db: {
    url: required('DATABASE_URL'),
  },

  // JWT
  jwt: {
    accessSecret:  required('JWT_ACCESS_SECRET'),
    refreshSecret: required('JWT_REFRESH_SECRET'),
    accessTtl:     optional('JWT_ACCESS_TTL',  '15m'),
    refreshTtl:    optional('JWT_REFRESH_TTL', '30d'),
  },

  // Encryption (AES-256 for report data at rest)
  encryption: {
    key: required('ENCRYPTION_KEY'), // 32-byte hex string
  },

  // Session (kept for config compatibility — express-session removed, using stateless JWT)
  session: {
    secret: optional('SESSION_SECRET', 'nexgen-default-session-secret-change-in-prod'),
  },

  // NexGen API (OpenAI-compatible)
  // Live trading. Every switch defaults to off.
  // Practice credits only: there is no way to pay money in or take it out.
  predict: {
    enabled: optional('PREDICT_ENABLED', 'false') === 'true',
    // Taker fee rate in basis points: PREDICT_FEE_RATE=0.09 charges 0.09 x contracts x P x (1-P).
    feeBps: Math.round(Math.min(0.5, Math.max(0, Number(optional('PREDICT_FEE_RATE', '0.09')) || 0)) * 10000),
    // Only if your regulator, bank and customer terms allow the operator to keep interest.
    keepInterest: optional('PREDICT_KEEP_INTEREST', 'false') === 'true',
    startingCredits: Math.max(1, parseInt(optional('PREDICT_STARTING_CREDITS', '1000'), 10) || 1000),
    // 'practice' (free credits) or 'test' (full regulated flow on simulated money). Anything else switches it off.
    mode: optional('PREDICT_MODE', 'practice'),
    // Live mode stays locked until every one of these is set (see docs/PREDICT.md).
    live: {
      dcmApproval: optional('PREDICT_DCM_APPROVAL', ''),
      clearing: optional('PREDICT_CLEARING_APPROVAL', ''),
      legalSignoff: optional('PREDICT_LEGAL_SIGNOFF', ''),
      providerUrl: optional('PREDICT_PROVIDER_URL', ''),
      providerKey: optional('PREDICT_PROVIDER_KEY', ''),
      webhookSecret: optional('PREDICT_WEBHOOK_SECRET', ''),
      disclosures: optional('PREDICT_DISCLOSURES', '').split('|').map((s) => s.trim()).filter(Boolean),
      disclosureVersion: optional('PREDICT_DISCLOSURES_VERSION', ''),
    },
    allowedStates: optional('PREDICT_ALLOWED_STATES', '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
    dailyDepositLimit: Math.max(1, parseInt(optional('PREDICT_DAILY_DEPOSIT_LIMIT', '1000'), 10) || 1000),
  },

  trading: {
    enabled:          optional('TRADING_ENABLED', 'false') === 'true',
    customersEnabled: optional('CUSTOMER_TRADING_ENABLED', 'false') === 'true',
    liveEnabled:      optional('LIVE_TRADING_ENABLED', 'false') === 'true',
    adminEmails:      optional('TRADING_ADMIN_EMAILS', '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
    minPaperDays:     parseInt(optional('LIVE_MIN_PAPER_DAYS', '14'), 10),
    // Both must be set before any customer can trade. The first also gates live money.
    complianceApprovedBy: optional('TRADING_COMPLIANCE_APPROVED_BY', '').trim(),
    jurisdictions:    optional('TRADING_ALLOWED_JURISDICTIONS', '').split(',').map((j) => j.trim().toUpperCase()).filter(Boolean),
    customerAgentProposals: optional('CUSTOMER_AGENT_PROPOSALS_ENABLED', 'false') === 'true',
    adminKeys: {
      paper: { id: optional('ALPACA_PAPER_KEY_ID', ''), secret: optional('ALPACA_PAPER_SECRET_KEY', '') },
      live:  { id: optional('ALPACA_LIVE_KEY_ID', ''),  secret: optional('ALPACA_LIVE_SECRET_KEY', '') },
    },
    paperUrl: optional('ALPACA_PAPER_URL', 'https://paper-api.alpaca.markets'),
    liveUrl:  optional('ALPACA_LIVE_URL', 'https://api.alpaca.markets'),
    dataUrl:  optional('ALPACA_DATA_URL', 'https://data.alpaca.markets'),
  },

  // Interactive Brokers (OAuth 1.0a). Needs IBKR compliance approval for third-party use.
  ibkr: {
    enabled:      optional('IBKR_ENABLED', 'false') === 'true',
    futures:      optional('FUTURES_ENABLED', 'false') === 'true',
    indexOptions: optional('INDEX_OPTIONS_ENABLED', 'false') === 'true',
    consumerKey:   optional('IBKR_CONSUMER_KEY', ''),
    signatureKey:  optional('IBKR_SIGNATURE_KEY', '').replace(/\\n/g, '\n'),
    encryptionKey: optional('IBKR_ENCRYPTION_KEY', '').replace(/\\n/g, '\n'),
    dhPrime:       optional('IBKR_DH_PRIME', ''),
    realm:         optional('IBKR_REALM', 'limited_poa'),
    callbackUrl:   optional('IBKR_CALLBACK_URL', ''),
    baseUrl:       optional('IBKR_BASE_URL', 'https://api.ibkr.com/v1/api'),
    authorizeUrl:  optional('IBKR_AUTHORIZE_URL', 'https://interactivebrokers.com/authorize'),
    adminTokens: {
      paper: { token: optional('IBKR_PAPER_ACCESS_TOKEN', ''), secret: optional('IBKR_PAPER_ACCESS_SECRET', '') },
      live:  { token: optional('IBKR_LIVE_ACCESS_TOKEN', ''),  secret: optional('IBKR_LIVE_ACCESS_SECRET', '') },
    },
  },

  brave: {
    apiKey:    optional('BRAVE_API_KEY', ''),
    timeoutMs: parseInt(optional('BRAVE_TIMEOUT_MS', '15000'), 10),
  },

  // Stripe subscriptions. Off unless switched on AND both keys are present.
  contact: {
    apiKey: optional('RESEND_API_KEY', ''),
    to:     optional('CONTACT_TO', 'support@corverxis.com'),
    from:   optional('CONTACT_FROM', 'NexGen Finance <contact@nexgenaifinance.com>'),
    apiUrl: 'https://api.resend.com/emails', // tests point this at a stand-in
  },

  billing: {
    get enabled() { return this.requested && Boolean(this.secretKey && this.webhookSecret); },
    requested:     optional('BILLING_ENABLED', 'false') === 'true',
    secretKey:     optional('STRIPE_SECRET_KEY', ''),
    webhookSecret: optional('STRIPE_WEBHOOK_SECRET', ''),
    compEmails:    optional('BILLING_COMP_EMAILS', '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
    apiHost:       {}, // tests point this at a stand-in
    // Price IDs made in the Stripe dashboard. Any left blank is created by the app.
    priceIds: {
      STARTER: { month: optional('STRIPE_PRICE_ANALYST_MONTHLY', ''), year: optional('STRIPE_PRICE_ANALYST_YEARLY', '') },
      PRO:     { month: optional('STRIPE_PRICE_PRO_MONTHLY', optional('STRIPE_PRICE_DESK_MONTHLY', '')),    year: optional('STRIPE_PRICE_PRO_YEARLY', optional('STRIPE_PRICE_DESK_YEARLY', '')) },
    },
  },

  nexgen: {
    apiKey:    required('NEXGEN_API_KEY'),
    baseUrl:   required('NEXGEN_BASE_URL'),
    model:     optional('NEXGEN_MODEL', 'nexgen-flash-v1'),
    maxTokens: parseInt(optional('NEXGEN_MAX_TOKENS', '4096'), 10),
    timeoutMs: parseInt(optional('NEXGEN_TIMEOUT_MS', '180000'), 10),
  },

  // OAuth2 providers
  oauth: {
    google: {
      clientId:     optional('GOOGLE_CLIENT_ID'),
      clientSecret: optional('GOOGLE_CLIENT_SECRET'),
      callbackUrl:  optional('GOOGLE_CALLBACK_URL', 'https://nexgen-finance.onrender.com/api/auth/google/callback'),
    },
    github: {
      clientId:     optional('GITHUB_CLIENT_ID'),
      clientSecret: optional('GITHUB_CLIENT_SECRET'),
      callbackUrl:  optional('GITHUB_CALLBACK_URL', 'https://nexgen-finance.onrender.com/api/auth/github/callback'),
    },
    microsoft: {
      clientId:     optional('MICROSOFT_CLIENT_ID'),
      clientSecret: optional('MICROSOFT_CLIENT_SECRET'),
      callbackUrl:  optional('MICROSOFT_CALLBACK_URL', 'https://nexgen-finance.onrender.com/api/auth/microsoft/callback'),
      tenantId:     optional('MICROSOFT_TENANT_ID', 'common'),
    },
  },

  // CORS
  cors: {
    origins: optional('CORS_ORIGINS', 'http://localhost:3000').split(','),
  },

  // Redis (optional — rate limit fallback to memory if absent)
  redis: {
    url: optional('REDIS_URL', ''),
  },

  // Frontend
  frontend: {
    url: optional('FRONTEND_URL', 'http://localhost:10000'),
  },

  // Compliance
  compliance: {
    secRetentionYears: parseInt(optional('SEC_RETENTION_YEARS', '7'), 10),
    policyVersion:     optional('POLICY_VERSION', '1.0.0'),
    dpoEmail:          optional('DPO_EMAIL', 'privacy@corverxis.com'),
  },

  // Logging
  log: {
    level: optional('LOG_LEVEL', 'info'),
    dir:   optional('LOG_DIR', './logs'),
  },

  isProd: () => config.env === 'production',
  isDev:  () => config.env === 'development',
};

module.exports = config;
