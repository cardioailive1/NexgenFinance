# NexGenPredict

A yes/no prediction market on **practice credits**. There is no deposit, withdrawal or payment code.

## Switch it on (Render → Environment)
| Variable | Value |
|---|---|
| `PREDICT_ENABLED` | `true` |
| `TRADING_ADMIN_EMAILS` | Google email(s) of whoever runs the markets |
| `PREDICT_STARTING_CREDITS` | optional, default 1000 |

Administrators (Google sign-in) create and settle markets, pause trading and suspend users.
They cannot trade. Everyone else who is signed in can.

## Rules
- A YES plus a NO contract is always worth 100 cents. Price then time priority; no self-trades.
- Buying the opposite side of a holding closes it.
- Void pays 50 cents to every contract.
- Every order, market, settlement and pause is written to the audit log.

## Revenue
- **Trading fee:** `PREDICT_FEE_RATE` (default 0.09) x contracts x P x (1-P), rounded up to the cent, once per
  order. Only the order that trades immediately pays. 100 contracts at 50c = $2.25. Set 0 to switch off.
  Tell customers about the fee in your terms and disclosures before going live.
- **Interest:** off unless `PREDICT_KEEP_INTEREST=true`. Record amounts from bank statements under Revenue.
- **Data API:** create a key per institution under Revenue (invoicing is outside the app). Send
  `Authorization: Bearer <key>` to `GET /api/predict/data/markets` or `/api/predict/data/trades?after=<at>`.
  Prices and volumes only, 120 requests a minute.

## Test mode (simulated money, full regulated flow)
| Variable | Value |
|---|---|
| `PREDICT_MODE` | `test` |
| `TRADING_ADMIN_EMAILS` | **two** Google emails: one proposes, the other approves |
| `PREDICT_ALLOWED_STATES` | e.g. `NY,NJ` (empty = nobody passes identity) |
| `PREDICT_DAILY_DEPOSIT_LIMIT` | optional, default 1000 |

Customers: verify identity (use made-up details; a name containing REVIEW goes to manual review),
accept disclosures, make a simulated deposit, trade, request withdrawal.
Practice, test and live data are stored separately.

## Live mode (real money)
`PREDICT_MODE=live` stays **locked** until all of these are set, then two administrators open it under
NexGenPredict → Compliance. One administrator can close it. Customers can request withdrawals while closed.
The server cannot verify an approval; it records the reference you enter.

`PREDICT_DCM_APPROVAL`, `PREDICT_CLEARING_APPROVAL`, `PREDICT_LEGAL_SIGNOFF`, `PREDICT_PROVIDER_URL`,
`PREDICT_PROVIDER_KEY`, `PREDICT_WEBHOOK_SECRET` (32+ characters), `PREDICT_DISCLOSURES` (items separated by `|`),
`PREDICT_DISCLOSURES_VERSION`, `PREDICT_ALLOWED_STATES`, two `TRADING_ADMIN_EMAILS`.

### Provider connection
No vendor is built in. `PREDICT_PROVIDER_URL` points at a service you or your vendor run (usually a small
adapter over the vendor's API) with:

| We call | Body / answer |
|---|---|
| `POST /identity` | `{reference, email, name, dob, address, state}` → `{url?}` |
| `POST /payments` | `{reference, customer, amount, currency}` → `{url?}` |
| `POST /payouts` | same; must honour `Idempotency-Key` |
| `GET /balance` | `{amount}` held for customers |

Amounts are whole cents. It calls back `POST /api/predict/webhooks/provider` with `{type, reference, amount}`,
headers `X-Provider-Timestamp` (unix seconds) and `X-Provider-Signature`
(hex HMAC-SHA256 of `timestamp.rawBody` using the webhook secret). Types: `identity.approved`,
`identity.rejected`, `payment.succeeded`, `payment.failed`, `payment.reversed`, `payout.paid`, `payout.failed`.

See PREDICT-READINESS.md for what is still needed before launch.

## Scale
State is kept as JSON rows and every order runs one at a time. That suits testing, not a high-volume exchange.
