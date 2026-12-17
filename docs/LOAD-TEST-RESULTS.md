# Load test results, 17 Dec 2026

Branch `claude/load-testing`. Plan: `docs/LOAD-TESTING-PLAN.md`. Harness: `load/`.

**Setup.** One API process and one worker, each capped at 1 GB of Node memory, running from source with swc. Postgres 16 and Redis in the shared Docker containers. Database `kasuwa_load`, Redis DB 9. Data: 20k companies, 100k contacts, 30k deals, 200k tasks, one tenant, one admin account shared by all virtual users. The machine had only 2 to 3 GB free memory and was shared with other sessions, so absolute numbers are pessimistic. The comparison between before and after is the useful part.

Port note: Node's `fetch` refuses port 4190 ("bad port"), so the stack ran on 4191.

## Results

| Scenario | Profile | Before | After | Notes |
|---|---|---|---|---|
| Contact list (5 endpoints mixed) | 1 user | p50 150-230 ms | not re-run | |
| Contact list | load (50 users, 5 min) | p50 6.0 s, p95 6.8 s, p99 7.1 s, 15 req/s total, 0 errors | p50 0.8 s, p95 2.9 s, p99 3.7 s, about 43 req/s, 0 errors | fix 1 |
| Contact list | stress | not run before the fix | first p95 over 2 s at 50 users; stopped at 75 users (p95 3.1 s, 0 errors) | |
| Create + edit + read a contact | load, 3 min | p50 41-67 ms, p95 123-194 ms, p99 241-358 ms, 21 req/s each, 0 errors | not re-run | healthy |
| Sign-in + /me | load, 3 min | login p50 59 ms, p95 109 ms, p99 241 ms, 31 req/s, 0 errors | not re-run | healthy (throttle disabled) |
| Wallboard + dashboards | load, 3 min | p50 31 / 16 ms, p95 46 / 23 ms, 5 req/s, 0 errors | not re-run | healthy |
| Inbox poll + 100 SSE streams | load, 3 min | list p50 31 ms, p95 136 ms, p99 532 ms; SSE connect p95 55 ms; 0 errors | not re-run | healthy |
| Mixed (60% reads, 25% writes, 15% sign-in) | load, 5 min | not run before the fix | every call p50 1.6-2.6 s, p95 3.5-5.2 s, 0 errors | still slow: shares the DB with the unindexed name sort/search below |
| Telephony webhook burst | load | 99.8% timeouts (30 s) | 95.7% timeouts | fix 3 helped primary numbers only; calls from unknown numbers still scan |
| 100k import (UI path) | one run | | 77 rows/s for 87,400 rows (about 19 min), then **stalled** when the Redis container went away | not finished; no figure for the last 12,600 rows |
| Campaign send, public pages | not run | | | |

Peak memory: API 402-506 MB, worker 448 MB. Postgres connections peaked at 11-12 of a pool of 10 (plus monitor). The Postgres container used 3 to 3.6 cores during list load.

## Bottlenecks found

1. **Contact list sorted the whole table.** The default order is `created_at desc nulls last, id desc nulls last`. The list index is `(tenant_id, created_at desc, id desc)`, whose nulls order is the opposite, so Postgres sorted all 100k rows on every call (about 490 ms under load, 9 ms with the index). Fixed in `core/records/query.ts`: no `nulls last` on `id` and `createdAt`, which can never be null.
2. **Exact `count(*)` on every list call.** About 78 ms of sequential scan over 100k rows, with row-level security evaluated per row, holding one of 10 pool connections. Fixed in `records.service.ts`: counts of 5,000+ rows are reused for 15 seconds and concurrent callers share one recount. Smaller sets stay exact. The 15 s staleness for large lists is the trade-off; say if it is not acceptable.
3. **Caller lookup scanned the contact table.** The incoming-call lookup used one query with an OR over the primary and extra phone numbers, so the phone-tail index was unusable (1-2 s per call). Primary numbers now use the index first (about 5 ms) and extra numbers are searched only if that finds nobody. A caller who is not in the system still pays a scan of about 0.5 s. I tried a partial and two expression indexes for the extra numbers and Postgres would not use them; this needs a decision (a separate normalised phone table is the clean answer).
4. **Event processing is slow: about 46 events/s.** Each record change runs 29 handlers in turn. Samples show field metadata (`object-def.ts`, `loadObjectDefs`) re-read from the database for every validation and event, plus a per-tenant audit hash chain that serialises on an advisory lock. Importing 100k contacts creates 100k events, so downstream automations would lag by about 35 minutes. The seed (350k records) left 380k undispatched events, which also polluted the telephony measurement until I discarded them. Not fixed: caching `loadObjectDefs` needs a cache version tied to every metadata change (including app manifest sync), which touches several modules.
5. **Sorting by name and "contains" search are unindexed.** Sort by first name and `contains` filters scan and sort 100k rows (about 175 ms each, 1.7-2.6 s p50 under load). A plain expression index and a trigram index on first name were tried and not chosen by the planner, so they were dropped.
6. **Import poll endpoint slow under load.** `GET /imports/:id` took 15 s p50 while the import ran (this is the same saturated database).

## Harness fixes made along the way

Sign in again on an expired token (the 15-minute access token ended the first seed), resumable seed, correct filter syntax and deal amount field, monitor needs `DATABASE_OWNER_URL`.

## Not done

Campaign send (needs a list and sending-domain setup and a worker), public endpoints, soak and spike profiles, re-running writes/inbox/wallboard after the fixes, finishing the 100k import (the Redis container `kasuwa-redis` was no longer running at 09:51, after about 87% of the import; I did not start it because the rules forbid `docker compose`), browser time-to-interactive on the 100k list.

## Suggested pass criteria check (from the plan)

Reads p95 under 500 ms: fails for the 100k contact list at 50 users (2.9 s) even after the fixes; passes for inbox, wallboard and single-record reads. Writes p95 under 1 s: passes alone (194 ms), fails in the mixed run (3.9 s). Error rate under 0.5%: passes everywhere except telephony. 100k import under 15 minutes: not met (about 21 minutes at 77 rows/s, and it did not finish).

## Update: event backlog (17 Dec, afternoon)

**Change.** Object and field definitions were re-read from the database (about 1,300 fields, 250 kB) for every handler of every event. They are now cached per tenant and re-read only after a metadata edit. A new `metadata_epoch` table (one row per tenant) is bumped by row triggers on `object_metadata` and `field_metadata`, so every writer is covered, including raw SQL and other processes. The cache key is the epoch plus the row's `xmin`, so a rolled-back edit is never mistaken for a committed one. Migration `20270121010000_load_metadata_epoch.sql`; code in `modules/metadata-advanced/object-def.ts`; tests in `test/object-defs-cache.test.ts`.

**Result** (same 21k-job backlog, import finished, one worker, concurrency 5):

| | Events per second |
|---|---|
| Before | about 47 |
| After | 82 to 100 |

A 100k import now leaves automations about 17-20 minutes behind instead of 35.

**Next ceiling.** The per-tenant audit hash chain. In samples, 35 of the active waits were on its advisory lock, and the other handlers now mostly wait behind it. It has to be written in order, so more worker concurrency will not help; batching several events into one chain write is the next step, and it changes the audit design.

**Redis memory.** The shared Redis container has a 256 MB limit. About 112k queued event jobs (about 1.5 kB each) filled it and it was killed twice (exit 137, OOM), once during the import and once while draining. A 100k import can exhaust a 256 MB Redis before the workers catch up, so size Redis for the largest import or cap the import's event rate.

**Import.** The import resumed after Redis returned and finished all 100,000 rows (about 209k contacts in `kasuwa_load`). The end-to-end time for the last 12,600 rows was not captured.
