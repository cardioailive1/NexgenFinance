# Agent system: handoff and runbook

## Architecture
`POST /api/agents/run` streams one JSON event per line (`agent`, `ping`, `result`, `error`).

Research → Calculator tool → Analysis → Risk & Compliance → Action → Quality → Reviser (only on REVISE or a missing section; at most once)

| Part | File (under `src/backend/`) |
|---|---|
| Teams and prompts | `services/agents/definitions.js` |
| Orchestration, logs, metrics | `services/agents/orchestrator.js` |
| Calculator tool | `services/agents/calculator.js` |
| Deterministic quality checks | `services/agents/quality.js` |
| HTTP, credits, saving, audit | `controllers/agentController.js` |
| UI | `../frontend/public/agents.js` |

## Integrations
NexGen chat completions (all agents), Brave Search (market and trading; receives the subject only), PostgreSQL via Prisma.

## Rules the system keeps
- The Action Agent recommends. Nothing is executed, sent or traded.
- Attached documents are treated as data and never sent to web search.
- One run costs one report credit, refunded if the run fails.
- The Quality Agent scores the draft only; a revised report is not re-scored.

## Testing
- `npm run test:agents`: offline regression tests. Run before every merge.
- `npm run eval:agents -- --save`: record a baseline against the live model.
- `npm run eval:agents`: compare after changing prompts or models.

## Deployment
Merge to `staging`, check the staging service (`render.staging.yaml`), then merge to `main`.
Rollback: in Render, Deploys → pick the last good deploy → Rollback.

## Monitoring
- Logs: search `agent step`, `agent step failed`, `agent run complete`. Each has a `runId`.
- `GET /api/agents/metrics` (admin role): runs, failures, revisions, tokens, time per agent. Resets on restart.
- Render: set health check alerts on `/health`.

## Runbook
| Symptom | Check |
|---|---|
| `NexGen API 401` | `NEXGEN_API_KEY` |
| `timed out` | Raise `NEXGEN_TIMEOUT_MS`, or use a faster `NEXGEN_MODEL` |
| Verdict often `UNREVIEWED` | Model is not returning JSON; tighten the Quality prompt or use a larger model |
| No web results | `BRAVE_API_KEY`, plan limits, `Brave search failed` in logs |
| "A run is already in progress" after a crash | Restart the service |

Limits: the one-run-per-user lock and the metrics live in memory, so keep a single instance or move both to Redis.

## Post-launch support checklist (30 days)
- Week 1: review failed runs daily; save the evaluation baseline.
- Weeks 2–3: add evaluation cases from real user problems.
- Week 4: review quality verdicts, cost per run and speed; confirm the owner for ongoing support.
