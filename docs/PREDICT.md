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

## Test mode (simulated money, full regulated flow)
| Variable | Value |
|---|---|
| `PREDICT_MODE` | `test` |
| `TRADING_ADMIN_EMAILS` | **two** Google emails: one proposes, the other approves |
| `PREDICT_ALLOWED_STATES` | e.g. `NY,NJ` (empty = nobody passes identity) |
| `PREDICT_DAILY_DEPOSIT_LIMIT` | optional, default 1000 |

Customers: verify identity (use made-up details; a name containing REVIEW goes to manual review),
accept disclosures, make a simulated deposit, trade, request withdrawal.
Practice and test data are stored separately. There is no live mode.

See PREDICT-READINESS.md for what is still needed before launch.

## Scale
State is kept as JSON rows and every order runs one at a time. That suits testing, not a high-volume exchange.
