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

## Before any real money (not built)
Needs securities/derivatives counsel first. At minimum: CFTC designation as a contract market (DCM),
clearing through a registered derivatives clearing organization (DCO), identity checks (KYC/AML),
market surveillance, segregated customer funds with a payment provider, and a state-by-state position.

## Scale
State is kept as JSON rows and every order runs one at a time. That suits a pilot, not a high-volume exchange.
