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
