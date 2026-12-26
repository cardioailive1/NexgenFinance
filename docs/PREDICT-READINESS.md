# NexGenPredict: regulatory readiness

A working list for counsel and the application team. It is **not** legal advice and not a finding that
anything complies. Status: **Built** = software exists and is tested on simulated money;
**Partial** = some software, more needed; **Open** = not done (mostly policy, people or contracts).

Sources to work from: CFTC "How to Become a Designated Contract Market", 17 CFR Part 38 (Form DCM) and
17 CFR Part 39 (Form DCO).

## DCM core principles
| # | Principle | Status | In the build / still needed |
|---|---|---|---|
| 1 | Designation as contract market | Open | File Form DCM |
| 2 | Compliance with rules | Partial | Suspensions, audit trail. Need rulebook, compliance staff |
| 3 | Contracts not readily subject to manipulation | Partial | Written rules, deciding source, second approval and attestation. Need per-contract analysis (Part 38 Appendix C) |
| 4 | Prevention of market disruption | Partial | Market and exchange pause, surveillance flags. Need real-time monitoring and procedures |
| 5 | Position limits or accountability | Partial | Fixed per-market limit. Need limits set per contract |
| 6 | Emergency authority | Partial | Pause, suspend. Need written authority |
| 7 | Availability of general information | Partial | Rules shown per market. Need public website |
| 8 | Daily publication of trading information | Partial | `/api/predict/daily` (signed in). Must be public |
| 9 | Execution of transactions | Built | Central order book, price then time priority |
| 10 | Trade information | Partial | Orders, cancels, trades recorded and exportable |
| 11 | Financial integrity of transactions | Partial | Fully collateralised, reconciliation. Needs real clearing |
| 12 | Protection of markets and participants | Partial | No self-trades, admins cannot trade, pattern flags |
| 13 | Disciplinary procedures | Open | |
| 14 | Dispute resolution | Open | |
| 15 | Governance fitness standards | Open | |
| 16 | Conflicts of interest | Partial | Admins barred from trading, two-person approvals |
| 17 | Composition of governing boards | Open | |
| 18 | Recordkeeping | Partial | Append-only in the app, not tamper-proof storage. Need retention policy and WORM storage |
| 19 | Antitrust considerations | Open | |
| 20 | System safeguards | Open | Security testing, disaster recovery, capacity, monitoring |
| 21 | Financial resources | Open | Capital |
| 22 | Diversity of boards | Open | |
| 23 | Securities and Exchange Commission | Open | |

## Clearing, money and customers
| Area | Status | Notes |
|---|---|---|
| Clearing (DCO registration or a partner DCO) | Open | Decide this first: it changes the architecture |
| Customer funds | Partial | Simulated ledger and reconciliation. Needs bank and payment provider |
| Identity, sanctions, AML | Partial | Simulated check, encrypted details, manual review. Needs vendor and AML programme |
| Customer protection | Partial | Draft disclosures, deposit limits, self-exclusion |
| Fees, tax reporting, complaints | Open | |
| State-by-state position | Open | `PREDICT_ALLOWED_STATES` stays empty until counsel decides |

## Known technical limits (fix before a capacity test)
- State is JSON rows; all orders run one at a time.
- Surveillance, export and daily figures read every record each time.
- One deposit limit, position limit and price tick for all contracts.
- Administrator accounts have no separate roles or enforced multi-factor sign-in.

## Order of work
1. Engage derivatives counsel; decide own DCO or partner.
2. Run test mode with staff; record defects.
3. Move to proper database tables; independent security and load tests.
4. Write rulebook and compliance manual; hire a chief compliance officer.
5. File. Connect the payment and identity provider (docs/PREDICT.md), test it in their sandbox, and open live mode only after approval.
