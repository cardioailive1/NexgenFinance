# Live trading: setup and runbook

## Before switching customers on
Customers meeting securities requirements does **not** cover Corverxis as the software vendor.
Have a securities attorney confirm what registration, agreements, disclosures and record-keeping apply,
and check Alpaca's terms for offering a third-party app (customers connect their own API keys).

## Switches (server environment, all default off)
| Variable | Effect |
|---|---|
| `TRADING_ENABLED=true` | Shows Live Trading to administrators |
| `TRADING_ADMIN_EMAILS` | Comma-separated; must sign in with **Google** |
| `CUSTOMER_TRADING_ENABLED=true` | Allows customers (also needs the in-app switch and per-customer approval) |
| `LIVE_TRADING_ENABLED=true` | Allows real money (also needs the in-app switch and 14 days of paper history) |

Administrator keys: `ALPACA_PAPER_KEY_ID`, `ALPACA_PAPER_SECRET_KEY` (and `ALPACA_LIVE_*`).
Customers enter their own keys in the app; they are stored encrypted.

## Rollout
1. Set `TRADING_ENABLED`, your email and paper keys. Run the schema update (`npx prisma db push`).
2. Paper trade for at least 14 days.
3. Legal sign-off, then `CUSTOMER_TRADING_ENABLED` and the in-app switch.
4. Live last.

## Safety behaviour
- Long-only limit day orders in whole shares; no leverage, shorting, options or futures.
- Each order is checked when proposed and again on approval. Proposals expire after 10 minutes.
- The agent only proposes. A person approves every order.
- Kill switch cancels **all** open orders in that Alpaca account, including ones placed elsewhere. It does not sell positions.
- Daily loss limit stops new buys; sells stay allowed.

## If something goes wrong
1. Administrator: tick **Halt ALL trading**, or set `TRADING_ENABLED=false` (this does not cancel open orders).
2. Check and cancel in the Alpaca dashboard.
3. An order marked `unknown` may have reached the broker: check there before retrying.
4. Order records: `SystemConfig` keys `trading:order:*`; actions: audit log `TRADE_ACTION`.

Single instance only: the one-submission-at-a-time lock is in memory.

## Interactive Brokers, futures and index options

Off until **both** the server variable and the administrator switch are on, the customer is granted
the product, and the person has accepted its risk disclosure.

| Product | Server variable | Admin switch |
|---|---|---|
| Any IBKR trading | `IBKR_ENABLED` | Interactive Brokers on |
| Index futures | `FUTURES_ENABLED` | Futures on |
| Index options | `INDEX_OPTIONS_ENABLED` | Index options on |

Controls: buy to open and sell to close only; micro futures, XSP and DJX by default; contract,
exposure, margin, premium and daily-loss limits; no new futures within 5 days of expiry or options
within 2; real-time quotes required; broker warnings shown to the person and never auto-accepted;
futures and options orders carry `manualIndicator` and `extOperator`.

### IBKR setup
1. Apply to IBKR for third-party Web API access (OAuth 1.0a). Their estimate is about 8-14 weeks.
   Automated trading vendors must show registration, or a legal opinion that none is needed.
2. IBKR issues the consumer key. Set `IBKR_CONSUMER_KEY`, the two RSA private keys and
   `IBKR_DH_PRIME` (hex) in Render. Register the callback
   `https://<your-host>/api/trading/ibkr/callback` and set it as `IBKR_CALLBACK_URL`.
3. For your own account (IBKR offers OAuth to advisors, organizations, introducing brokers and vendors,
   so a personal individual account may not qualify), set `IBKR_PAPER_ACCESS_TOKEN` and `IBKR_PAPER_ACCESS_SECRET`.
   IBKR paper account numbers start with `D`; a mismatch with the chosen mode is refused.

### Compliance checklist (your lawyer and compliance officer, not the code)
- [ ] Registration or written exemption opinion: investment adviser / broker-dealer (SEC, FINRA, states)
- [ ] Futures: CTA registration with CFTC and NFA membership, or written exemption
- [ ] Replace the placeholder disclosures in `services/trading/compliance.js` with approved text
- [ ] Customer agreement, privacy notice, suitability / eligibility procedure and supervision procedures
- [ ] Marketing review, including hypothetical (backtest) performance wording
- [ ] Books-and-records retention (export: Administrator controls, Export records), backups
- [ ] Incident response, business continuity and vendor (IBKR, Alpaca, NexGen) review
- [ ] Market data licences for every user who sees quotes
- [ ] Only then set `TRADING_COMPLIANCE_APPROVED_BY` and `TRADING_ALLOWED_JURISDICTIONS`

The software records the sign-off name; it cannot check that the work behind it was done.
Not tested against real IBKR: confirm every order path on an IBKR paper account first.
