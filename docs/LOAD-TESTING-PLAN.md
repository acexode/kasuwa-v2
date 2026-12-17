# Load and stress testing plan

Status: planned, not started. Starts after the Settings E2E agents (chapters 25 and 26) finish and their fixes are committed.

## Why a separate setup
The functional suite runs against `next dev`, a shared Postgres/Redis and a machine with tight memory. Numbers from that setup measure the setup, not Kasuwa. Load tests therefore run against:

- a production web build (`next build` + `next start`) and the API started without `--watch`, with `WORKER_INLINE=false` and a real worker process;
- their own database (`kasuwa_load`, created with `npm run db:create -w @kasuwa/api -- kasuwa_load`), seeded with at least 100k contacts, 20k accounts, 30k deals, 200k activities, 50 users;
- no other heavy process running (no Playwright, no vitest).

Never run `docker compose`. Use the existing Postgres (5440) and Redis (6390) containers with the separate database and a separate Redis DB index.

## Tooling
k6 (single binary, scripts in `load/`), plus `pg_stat_statements` and Node `--cpu-prof` for finding hot spots. Results go to `load/results/` (gitignored) and a summary table in this file.

## Scenarios
| # | Scenario | Traffic shape |
|---|---|---|
| 1 | Sign-in and session refresh | 50 users, ramp 1 min |
| 2 | Contact list, search, filters, sort | read-heavy, 100 users |
| 3 | Create and edit records (contact, deal, task) | write-heavy, 50 users, validates RLS cost |
| 4 | Inbox and conversation polling plus SSE | 100 agents holding connections |
| 5 | Wallboard and report reads | 30 users refreshing every 5 s |
| 6 | Telephony webhook intake | burst of 500 signed call events in 10 s |
| 7 | Campaign send of 50k recipients | queue depth, send rate, worker memory |
| 8 | Import of 100k rows | rows per second after the bulk-path change, compared with the 23 rows/s baseline |
| 9 | Public endpoints: booking page, forms, portal | 200 anonymous users |
| 10 | Mixed day: scenarios 2, 3, 4, 5 together | 150 virtual users |

## Profiles run for each scenario
1. **Baseline**: 1 user, to get the unloaded latency.
2. **Load**: the expected user count for 20 minutes.
3. **Stress**: ramp until error rate passes 2% or p95 passes 3 s, then record the break point and what failed first.
4. **Spike**: 10x traffic for 60 s, then back to normal; check recovery.
5. **Soak** (scenario 10 only): load level for 60 minutes; watch memory, open connections, queue backlog.

## Measured per run
p50 / p95 / p99 latency per endpoint, error rate by status code, throughput, API and web RSS memory, Postgres connections and slowest queries, Redis memory, BullMQ queue depth and job age, and for browsers the time to interactive on the contact list with 100k records.

## Pass criteria (proposed, to be agreed)
- Reads p95 under 500 ms, writes p95 under 1 s at the expected load.
- Error rate under 0.5% at load, no data loss in any run.
- Recovery to baseline latency within 2 minutes of a spike ending.
- No memory growth of more than 10% across the soak.
- 100k import finishes in under 15 minutes.

## Deliverables
- `load/` scripts and a seed script.
- A report with graphs and a ranked list of bottlenecks, each with a fix or a ticket.
- Fixes for the worst offenders, re-measured.

## Known suspects going in
- Per-row creation in the old import path (about 23 rows/s).
- Count queries on very large lists.
- Wallboard and report aggregates over large call tables.
- Polling in the inbox and import status.
- Telephony event SSE that carries the token in the query string.
