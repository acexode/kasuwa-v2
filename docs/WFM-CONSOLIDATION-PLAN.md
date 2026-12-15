# WFM consolidation plan (11 services into a modular core)

Status: research draft, 2026-12-15. Read-only study of `C:\dev\freelance\WFM`. Nothing was run, built or modified there.
Owner direction: consolidate now while production data is small. WFM stays a standalone product and later gets one additive connector API for Kasuwa.

Legend: **[V]** verified in code or config (path cited). **[A]** assumption, needs owner or ops confirmation.

## 0. Headline findings

1. **Production does not use Kong.** Each service has its own `Jenkinsfile` that sets Helm `ingress.path(s)` and a per-service `.env` secret (`apps/*/Jenkinsfile`) [V]. Kong (`apps/api-gateway/kong.yml`) is only the docker-compose path and dev path (`docs/DEPLOYMENT.md` L133-138) [V]. So "gateway route changes" in production means editing Jenkinsfile ingress lists plus a new deploy token. Kong and the Vite proxy need edits too, but they are not the prod risk.
2. **Cross-service references are all soft.** The only FKs in migrations are inside forecasting and analytics (grep of `REFERENCES`) [V]. Nothing references another service's DB. That makes the data merge a copy plus rename, not a re-keying.
3. **Only one table-name collision**, `import_jobs` (forecasting vs workforce). The index and PK names `idx_import_jobs_tenant_id` and `pk_import_jobs` collide with it [V].
4. **Migration timestamps collide across services** (for example `1700000000000` in auth and vendor, `1700000003000` in forecasting, scheduling and admin/ai-copilot at `1700000009000`) [V]. They cannot be replayed into one DB in naive timestamp order.
5. **JWT is already shared.** HS256 with one `JWT_SECRET`, validated in every service by `createRequireAuth` (`packages/shared-auth`). Kong does not validate [V]. A merged app needs no token change and no forced logout.
6. **Three of the four cross-service HTTP edges point into forecasting**, which the candidate list keeps outside the core (section 3 argues to fold it in).
7. The working tree has uncommitted edits in `apps/analytics-service` (desktop-activity WIP) [V: `git status`]. Do not start refactors until that is committed. Both remotes here point at `ogtlimited/Workforce-Management-v2-FE` (the ogt one carries credentials in the URL); `CLAUDE.md` says `origin` is `acexode/wfm`. Confirm which is real before any push.

## 1. Current-state inventory

Source: `apps/*/src`, `apps/*/package.json`, `apps/*/Jenkinsfile`, `scripts/init-databases.sql`, `deploy/migrate-all.sh`. LOC is non-test, non-migration TypeScript (approximate) [V].

| Service | Port | DB | Tables | Migrations | LOC | Kafka produces | Kafka consumes (group) | HTTP calls out |
|---|---|---|---|---|---|---|---|---|
| auth | 4510 | wfm_auth | 3 (`tenants`, `users`, `refresh_tokens`) | 3 | 1.2k | none | none | none. Redis in config |
| admin | 4509 | wfm_admin | 6 (`api_keys`, `audit_log`, `feature_flags`, `integration_configs`, `system_configs`, `tenant_notification_prefs`) | 5 | 1.1k | none (publishes audit via shared helper) | `audit.event` (admin-audit-group) | none |
| workforce | 4511 | wfm_workforce | 11 (`agents`, `agent_channels`, `agent_queues`, `agent_restricted_sites`, `agent_skills`, `agent_teams`, `import_jobs`, `sites`, `skills`, `teams`, `team_queues`) | 7 (plus `scripts/backfill-team-campaigns.ts`) | 1.9k | `agent.created`, `agent.updated`, `agent.imported` | none | auth `/internal/v1/agent-users`, forecasting `/internal/v1/campaigns` |
| scheduling | 4502 | wfm_scheduling | 9 (`business_rules`, `compliance_evaluations`, `schedules`, `schedule_exceptions`, `shift_slots`, `shift_swaps`, `shift_templates`, `timeoff_requests`, `vto_offers`) | 12 | 12.4k | `schedule.published`, `compliance.evaluated`, `timeoff.requested`, `timeoff.status.changed`, `timeoff.approved`, `timeoff.denied`, `shift.swap.accepted`, `vto.offer.claimed` | none | forecasting (8 endpoints), workforce (`/api/v1/agents`, `/internal/v1/agents`, `/internal/v1/sites`), agent-portal `/internal/v1/leave-balances/assert-sufficient` |
| agent-portal | 4504 | wfm_agent_portal | 2 (`leave_balances`, `leave_balance_transactions`) | 5 | 0.9k | none | `timeoff.status.changed` (agent-portal-leave-group) | workforce `/api/v1/agents`, scheduling `/api/v1/shift-slots`, `/shift-swaps`, `/vto-offers` |
| vendor | 4505 | wfm_vendor | 3 (`vendors`, `vendor_headcount_commitments`, `vendor_performance_snapshots`) | 11 | 0.8k | none | none | workforce `/internal/v1/agents`, scheduling `/internal/v1/shift-slots` |
| notification | 4507 | wfm_notification | 2 (`notification_logs`, `notification_preferences`) | 5 | 1.0k | none | `schedule.published`, `timeoff.requested`, `timeoff.status.changed`, `adherence.breach` (notification-service-group) | workforce `/api/v1/agents` (recipient resolution) |
| ai-copilot | 4506 | wfm_ai_copilot | 1 (`copilot_request_logs`) | 4 | 0.3k | none | none | none. Looks like a stub |
| forecasting | 4501 | wfm_forecasting | 24 (campaigns, clients, queues, forecast_*, requirement_*, drivers, dimensions, `import_jobs`, `workload_volumes`, and others) | 13 | 11.8k | `forecast.run.completed`, `ticket.volume.updated` | none | none |
| realtime | 4503 | wfm_realtime | 3 (`adherence_snapshots`, `agent_status_events`, `interval_actuals`) | 8 | 1.8k | `agent.status.changed`, `adherence.breach` | `agent.status.changed` (realtime-ws-group) | scheduling `/internal/v1/shift-slots`, `/schedule-exceptions`; workforce `/internal/v1/agents`; forecasting `/internal/v1/queues`. Redis, WebSocket `/ws`, adherence job |
| analytics (+ `src/activity`, collector) | 4508 | wfm_analytics | 11 (aggregated_metrics, report_*, compliance_report_facts, plus 7 activity tables incl. `devices`, `device_credentials`, `enrollment_tokens`) | 16 (top-level `migrations/`) | 7.8k | none | `schedule.published`, `agent.status.changed`, `ticket.volume.updated`, `forecast.run.completed`, `compliance.evaluated` (analytics-service-group); `schedule.published`, `timeoff.status.changed` (analytics-activity-group) | workforce `/internal/v1/agents`, scheduling `/internal/v1/...`, admin feature flags `/internal/v1/...` |

Notes:
- Table counts come from `@Entity('...')` names [V]. Forecasting has 26 entity files and 24 distinct table names, because workforce's `import_jobs` is counted in workforce.
- Kafka topics are the 16 constants in `packages/shared-types/src/events/topics.ts` [V]. **No consumer found** for `agent.created/updated/imported`, `shift.swap.accepted`, `vto.offer.claimed`, `timeoff.approved/denied` (grep of `KafkaTopic.*` in consumers) [V]. They are fire-and-forget today.
- Other shared pieces: six `@wfm/shared-*` packages plus `packages/demand-import` (forecasting only). Every tenant table gets FORCE RLS through `applyTenantRls` in `packages/shared-db/src/rls.ts`. The runtime role is `wfm_app` and `app.tenant_id` is set per request [V].
- Deploy: `.github/workflows/deploy.yml` runs after CI on `main`, uses `dorny/paths-filter` to pick changed services (one filter per service), then POSTs a webhook with a per-service token from `secrets.TOKENS`, gated by the `production` environment. Jenkins (`ogtl-build@dev` library) then builds and Helm-deploys each service [V]. Each service runs max 2 replicas, about 200-500Mi, with its `.env` mounted from a k8s secret [V].

## 2. Inter-service dependency map

Synchronous HTTP edges, caller to callee [V unless marked]. "x-key" means `x-internal-key` (`INTERNAL_API_KEY`).

```
workforce   -> auth        POST /internal/v1/agent-users         (x-key)   create login user on agent create
workforce   -> forecasting GET  /internal/v1/campaigns           (x-key)   Team.campaignId validation/labels
scheduling  -> forecasting staffing-requirements, contracts/resolve (x-key), shift-patterns,
                           campaign queues, forecast runs, staffing/materialize, queues, internal queue meta (x-key)
scheduling  -> workforce   GET  /api/v1/agents (user JWT), /internal/v1/agents, /internal/v1/sites
scheduling  -> agent-portal POST /internal/v1/leave-balances/assert-sufficient
agent-portal-> workforce   GET  /api/v1/agents
agent-portal-> scheduling  GET  /api/v1/shift-slots, shift-swaps, vto-offers
vendor      -> workforce   GET  /internal/v1/agents?vendorId
vendor      -> scheduling  GET  /internal/v1/shift-slots
notification-> workforce   GET  /api/v1/agents                   (recipient resolution)
realtime    -> scheduling  GET  /internal/v1/shift-slots, schedule-exceptions
realtime    -> workforce   GET  /internal/v1/agents
realtime    -> forecasting GET  /internal/v1/queues
analytics   -> workforce / scheduling  /internal/v1/*            (peers.client.ts)
analytics   -> admin       feature-flag lookup                   (featureFlag.client.ts)
```

Kafka edges (all via topics, tenant-scoped envelope):
```
scheduling -> schedule.published   -> notification, analytics(x2)
scheduling -> timeoff.requested    -> notification
scheduling -> timeoff.status.changed -> notification, agent-portal, analytics(activity)
scheduling -> compliance.evaluated -> analytics
forecasting-> forecast.run.completed, ticket.volume.updated -> analytics
realtime   -> agent.status.changed -> realtime itself (ws fan-out), analytics
realtime   -> adherence.breach     -> notification
any        -> audit.event          -> admin (audit_log)
```

### Which calls become in-process

If the core is auth + admin + workforce + scheduling + agent-portal + vendor + notification (+ ai-copilot), these edges disappear as HTTP:

| Edge | Replacement |
|---|---|
| workforce to auth agent-users | direct `UserService.createAgentUser(tx)`. Gains a single transaction: today a failed HTTP call can leave an agent without a login (the client logs and swallows errors, `workforce-service/src/clients/auth.client.ts` [V]) |
| scheduling to workforce (agents, sites) | `WorkforceFacade` interface, direct repo calls. Removes the user-JWT hop (`/api/v1/agents` with a forwarded bearer) |
| scheduling to agent-portal leave check | `LeaveBalanceService.assertSufficient()` in one DB transaction |
| agent-portal to workforce and scheduling | facades |
| vendor to workforce and scheduling | facades |
| notification to workforce | facade |
| analytics to admin feature flag | stays HTTP (analytics is outside) unless flags also move to a shared lib |

Still HTTP after the merge: core to forecasting (if kept separate), realtime to core (scheduling, workforce), analytics to core, forecasting to nothing. Those hit the core's `/internal/v1` and stay behind `INTERNAL_API_KEY`.

## 3. Proposed merge list

### 3.1 The core ("wfm-core", new workspace `apps/core-service`)

Merge: **auth, admin, workforce, scheduling, agent-portal, vendor, notification**. Also fold in **ai-copilot** (281 LOC, one table, no callers, no consumers [V]): it is not worth a deploy unit. Owner can instead park it.

Rationale:
- The seven form one tenant-scoped transactional domain and share the same JWT, roles and `x-tenant-id` flow.
- Scheduling is the hub: it calls workforce, agent-portal and forecasting, and every other member calls scheduling or workforce. Merging removes 9 of the 12 HTTP edges.
- Combined size is about 18k LOC with 36 tables, comfortably one modular monolith.
- Nothing in these seven needs a different runtime profile (no WebSockets, no heavy compute, no unauthenticated device traffic).

Structure: one Express app, one `DataSource`, modules `auth/`, `admin/`, `workforce/`, `scheduling/`, `portal/`, `vendor/`, `notification/`. Keep the existing routes-controllers-services-repositories layering inside each module. The only new rule: a module may call another module only through its exported facade (`modules/<x>/index.ts`), enforced with an ESLint `no-restricted-imports` rule. This keeps the future split option open.

### 3.2 Recommendation on forecasting (deviation from the candidate list)

**Include forecasting in the core, as a module with its own sub-schema, unless the owner has an operational reason not to.**
- Evidence it is the real master-data owner: campaigns, clients, queues and contracts live there. Scheduling makes 8 distinct calls into it (`scheduling-service/src/clients/forecasting.client.ts`), workforce validates `Team.campaignId` against it, realtime reads queues from it [V].
- Leaving it out keeps the largest remaining seam (campaign/queue master data) as HTTP, and the `Team.campaignId` dangling reference stays unenforceable (see section 4).
- Counter-argument: it is the heaviest (11.8k LOC, 24 tables, strategies, demand-import package) and compute-bound. Mitigate by running the same image twice with a `ROLE=core|forecast` env switch if CPU isolation is needed later (still one codebase).
- If the owner says keep it separate, everything below still works. Sections 4-8 mark the forecasting-dependent steps.

### 3.3 What stays separate

| Service | Why |
|---|---|
| realtime | Long-lived WebSockets (`/ws`), Redis, in-process adherence job, its own scaling profile. A core redeploy would drop every socket |
| analytics + desktop activity | Collector-facing unauthenticated `/api/v1/device` and `/activity` traffic with its own device-token auth, heavy aggregation, 16 migrations of its own, active WIP (uncommitted). Different threat surface and load. Keep it over HTTP/Kafka |
| web | Static SPA (nginx), unrelated |
| api-gateway (Kong) | Dev/compose only. Shrinks to 4 upstreams (see section 6) |

Analytics and realtime already read their data from other services by HTTP and Kafka, so they are agnostic to how the core is split internally.

## 4. Data merge plan

### 4.1 Target DB

New database `wfm_core` on the same cluster [A: same Postgres instance hosts all DBs in prod; confirm]. Reasons: old DBs stay untouched as the rollback source, no in-place table renames, a clean baseline. Table count about 36 (core without forecasting) or about 60 (with forecasting). Role model unchanged: owner `wfm` runs migrations, runtime `wfm_app` has FORCE RLS (`rls.ts`) [V]. `applyTenantRls` is idempotent and already loops over every table with `tenant_id`, so one run covers all merged tables.

Extensions needed in `wfm_core`: `uuid-ossp` (all DBs); `btree_gist` (forecasting [V]); `vector` only if ai-copilot or auth actually use it. `init-databases.sql` enables `vector` on `wfm_auth` and `wfm_ai_copilot`, but the only entity I found there is `copilot_request_logs` [V], so likely unneeded. [A]

### 4.2 Collisions

| Item | Where | Resolution |
|---|---|---|
| table `import_jobs` | workforce (`ImportJob.entity.ts`) vs forecasting | Rename workforce's to `agent_import_jobs` in the baseline; keep forecasting's name (or `demand_import_jobs`) |
| index `idx_import_jobs_tenant_id`, pk `pk_import_jobs` | both | Rename with the table |
| TypeORM entity class `ImportJob` (x2) | both | Rename the classes (`AgentImportJob`, `DemandImportJob`) so metadata does not clash in one `DataSource` |
| migration timestamps | e.g. `1700000000000` (auth, vendor), `1700000001000/1100` (workforce, notification), `1700000003000/3100` (forecasting, scheduling), `1700000009000` (admin, ai-copilot), `1800000000100/300` | Do **not** replay. Use a single baseline (4.3) |
| `migrations` bookkeeping table | one per DB | New DB gets one; old DBs keep theirs |
| Other tables, indexes, constraints | grep of idx/fk/chk/uq/pk names across all services | no other duplicates found [V] |

Also check `users.email` uniqueness semantics: unique per tenant or global? Merging does not change this because auth stays one table, but confirm the constraint is `(tenant_id, email)` [A].

### 4.3 Migration approach

1. Generate the schema for `wfm_core` from the **production** schemas, not from the entities: `pg_dump --schema-only` of each service DB, concatenated in module order, with the `import_jobs` rename applied by hand. Commit it as one baseline migration `core/migrations/1900000000000-CoreBaseline.ts` (raw SQL), followed by `applyTenantRls`.
2. A schema-parity test: load the baseline into a scratch DB and diff `information_schema` against the union of the old DBs (column names, types, nullability, indexes) except the declared renames. This is the main safety net.
3. All future migrations go in `core/migrations` with unique timestamps. Per-service migration dirs for merged services are frozen (kept for rollback) and removed one release after cutover.
4. `deploy/migrate-all.sh` gets `migrate_one core-service wfm_core`; the retired services are dropped from the list at the cleanup phase only.

Rejected alternative: replaying all 70+ historical migrations in a fixed module order. It preserves history but needs collision edits to already-shipped migrations and gives no benefit when production has a live schema to copy.

### 4.4 Data copy

Data is small [A: owner statement; get row counts first]. Use `COPY` per table (or `pg_dump --data-only --column-inserts` per source DB) into `wfm_core`, ordered: `tenants`, `users`, `sites`, `skills`, `teams`, `agents`, links, scheduling tables, portal, vendor, notification, admin. No FK ordering problem across modules (all soft), only within a module (forecasting and analytics internal FKs). Script lives in `scripts/ops/` as `copy-to-core.sh` plus a verifier that compares row counts and a per-table `md5(string_agg(...))` checksum. Both are idempotent (truncate then reload) so they can be re-run until the final freeze.

### 4.5 Cross-DB references and what to do with them

| Reference | Today | After |
|---|---|---|
| `teams.campaign_id` (workforce Team to forecasting Campaign). Comment in `team.entity.ts` L17 says campaigns live in forecasting's DB [V] | soft, validated through HTTP | If forecasting is merged: add a real FK `fk_teams_campaign` as a **later** migration, after an orphan check (`backfill-team-campaigns.ts` exists for data repair). If not merged: stays soft |
| `agents.user_id` to `users.id` | soft | add FK after orphan check (optional, phase 5) |
| `agents.vendor_id` to `vendors.id` | soft (migration `AgentVendorId`) | optional FK, same method |
| `shift_slots.agent_id`/`queue_id`/`campaign_id`/`contract_id`, `schedules.*` | soft | keep soft for queue/campaign if forecasting is separate; FK for agent_id is optional |
| `agent_queues`, `team_queues`, `vendor_*queue_id`, realtime/analytics `queue_id`/`campaign_id` | soft | unchanged |
| `tenant_id` everywhere | `tenants` only in auth DB, no FKs | a single FK to `tenants` per table is possible but not required. Skip in phase 1 |

Principle: **do not add new FKs in the same release as the merge.** Land the merge byte-for-byte equivalent, add constraints afterwards with orphan reports.

### 4.6 Rollback per data step

| Step | Rollback |
|---|---|
| Create `wfm_core` + baseline | `DROP DATABASE wfm_core`. No effect on running services |
| Data copy (pre-cutover) | truncate and re-run. Old DBs are never written by the copy |
| Cutover | See section 8. Old DBs are retained untouched and read-only for at least 2 weeks; reverting means repointing ingress to the old deployments. Writes made in `wfm_core` after cutover are lost unless a reverse-copy script (same tooling, reversed, for the handful of write-heavy tables: `shift_slots`, `timeoff_requests`, `agents`, `users`, `refresh_tokens`) is run. Build and rehearse it in Phase 3 |
| Post-cutover FK additions | each is its own migration with a `down` that drops the constraint |

## 5. Auth, JWT and internal key changes

Verified facts: HS256, one `JWT_SECRET` in every service; `createRequireAuth(JWT_SECRET)` plus `requireRole`; payload `sub`, `tenantId`, `roles` (`CLAUDE.md`, `packages/shared-auth/src/jwt.utils.ts`) [V]. Tenant context through RLS: `createTenantRlsMiddleware(dataSource)` plus `withTenantRls` [V]. `requireInternalKey` is copy-pasted per service (`forecasting-service/src/middleware/requireInternalKey.ts`, `scheduling-service/...`) [V].

Changes:
1. **Tokens stay valid across the cutover.** The core uses the same `JWT_SECRET`, same claims, same refresh-token table (copied). No logout, no SPA change.
2. Move `requireInternalKey` into `@wfm/shared-auth` (additive), one implementation, still `timingSafeEqual`.
3. `INTERNAL_API_KEY` is **still required** while realtime, analytics and (if separate) forecasting call or are called by the core. Not removable until or unless those are merged. Intra-core calls need no key.
4. The core mounts `/internal/v1` once, with the union of today's internal routes: workforce (`/agents`, `/sites`), scheduling (`/shift-slots`, `/schedule-exceptions`, `/time-off`), admin feature flags, auth `/agent-users` (now unused externally, remove it). Keep **path and response shapes identical** so realtime and analytics need zero code change at cutover. They only change `*_SERVICE_URL` env values to the core URL.
5. `/internal/v1` must not be reachable from the internet. Today it is not: no Kong route and no ingress path covers `/internal` [V: `kong.yml`, `Jenkinsfile` ingress lists]. Keep that invariant in the new ingress list, and add a test to `verify-gateway-routes`.
6. Secrets: one `.env` secret (`wfmcorebackend-prod`) replaces seven. The union of config keys must be reviewed: `check-env-drift` (`scripts/ci/check-env-drift*.ts`) already guards drift [V]. SMTP/Slack keys for notification, `SEED`/`INTERNAL_API_KEY`, and the four `*_SERVICE_URL` values vanish for in-process peers.
7. Rate limiting currently exists on the Kong auth route only, 60/min (`kong.yml` L26-31) [V]. In prod (ingress) there is none visible in repo [A]. Add `express-rate-limit` on `/api/v1/auth/*` in the core so merging does not silently drop what Kong gave in compose.

## 6. Gateway / ingress changes

Production (Helm ingress per Jenkinsfile) [V for current, A for how ingress controller resolves overlaps]:
- New `apps/core-service/Jenkinsfile`: app `wfm-core-backend`, a new port (propose **4500**), `ingress.paths` equal to the union of the seven old services' path lists:
  `/api/v1/auth, /api/v1/admin, /api/v1/agents, /api/v1/sites, /api/v1/teams, /api/v1/skills, /api/v1/queue-agent-counts, /api/v1/schedules, /api/v1/shift-slots, /api/v1/timeoff-requests, /api/v1/schedule-exceptions, /api/v1/shift-swaps, /api/v1/vto-offers, /api/v1/business-rules, /api/v1/shift-templates, /api/v1/coverage, /api/v1/portal, /api/v1/vendors, /api/v1/notifications, /api/v1/copilot` (+ forecasting's 10 prefixes if merged).
- Strip the same paths out of the old Jenkinsfiles at cutover. An ingress cannot route one path to two backends, so the flip must be one coordinated change. Realtime keeps `/api/v1/realtime,/ws`, analytics keeps `/api/v1/analytics,/api/v1/activity,/api/v1/device`.
- New deploy plumbing outside the repo: Jenkins job `wfm-core-backend`, k8s secret `wfmcorebackend-prod`, and a new key in `secrets.TOKENS` (the deploy job fails with "No token configured" otherwise, `deploy.yml`) [V]. **Needs ops** [A: owner controls these].
- `deploy.yml`: add a `wfm-core-backend` paths-filter (apps/core-service + the shared packages); remove retired filters at cleanup.
- Pre-cutover isolation: deploy the core with a **non-colliding preview path** (for example host-header or `/api/v1/_core-preview` mapping to port 4500) or cluster-internal only, so it can be smoke tested with real tokens before the flip [A: ingress capability].

Compose and dev:
- `kong.yml`: replace 7 services with one `core-service:4500` carrying the same route paths; keep realtime, analytics, (forecasting). The `verify-gateway-routes` script (`scripts/ci/verify-gateway-routes*.ts`, part of `npm run lint`) must be updated first, since it likely asserts one route set per service [A: read the script before changing].
- `apps/web/vite.config.ts` proxy: repoint 7 groups from 45xx ports to 4500 (explicit instruction in `CLAUDE.md`: update both the owning service and the Vite proxy).
- `scripts/dev-workspaces.mjs` / `dev-service.mjs`, `deploy/docker-compose.yml`, `deploy/migrate-all.sh`, `deploy/verify.sh` (health route `/api/v1/_health/<service>` per service), `scripts/init-databases.sql`, `docker-smoke` CI job (`ci.yml` L280-355): all enumerate the 11 services and need edits [V].
- Health routes: keep `/api/v1/_health/auth-service` etc. as aliases for a release so `verify.sh` and any monitors keep passing, or update them in one commit [V that paths exist].

## 7. Kafka impact

- **Topics do not change.** The 16 topic names and schemas (`shared-types/src/events`) stay, because realtime and analytics still produce or consume them, and the SPA may rely on timing via notifications [V].
- **Consumer groups: reuse the exact existing group ids** in the core: `admin-audit-group`, `notification-service-group`, `agent-portal-leave-group`. Offsets then carry over and no events are lost or replayed. Client ids may change. Stop the old consumer before the core's starts (same group, so Kafka would split partitions, which is also safe but confusing) [V group names].
- **Consumers are idempotent by contract** (`CLAUDE.md`), so a brief duplicate window during the flip is tolerated [A: spot-check notification and audit-log handlers].
- Intra-core event flows (scheduling to notification, scheduling to agent-portal, anything to admin audit) can keep going through Kafka initially. This is the lowest risk and nothing changes. Optional Phase 6: add an in-process event bus abstraction, with Kafka as an adapter, and stop round-tripping through the broker. Not a prerequisite, and it lowers the chance of data loss if Kafka is down.
- Cutover safety: add env `CORE_CONSUMERS_ENABLED` (default false on the preview deploy) so the preview instance does not consume production events or send duplicate emails and Slack messages during shadow running. **Notification is the dangerous one**: a shadow core would double-send. Also gate outbound channels (`SMTP`, `SLACK`) behind the same flag.
- Unconsumed topics (`agent.*`, `shift.swap.accepted`, `vto.offer.claimed`, `timeoff.approved/denied`) keep being produced. They are the natural hook for the Kasuwa connector (section 10).
- Kafka broker, Zookeeper and topic config unchanged.

## 8. Cutover strategy through the existing deploy path

Constraints [V]: pushing `ogt/main` runs CI then `deploy.yml`, which triggers every service whose paths changed, behind the `production` approval gate. Changing `packages/shared-*` triggers **all** services at once, so shared-package edits are high blast radius. Do those in a release separate from the merge.

Principles:
- Never push `main` for anything but a deliberate release. All work on `dev` (`CLAUDE.md` "Branching").
- Ship in releases that are each individually safe to deploy and revert.
- The old services are not deleted in the same release that cuts over.

Release train:

| Release | Content | Prod effect |
|---|---|---|
| R0 | Test hardening (below), `requireInternalKey` moved to shared-auth, no behavior change | all services redeploy, no change |
| R1 | `apps/core-service` code added to the repo. It is not deployed anywhere (no Jenkinsfile/ingress yet; no deploy filter) | none |
| R2 | Jenkinsfile + deploy filter + secret + token for `wfm-core-backend`. Deployed **dark**: own DB `wfm_core`, consumers disabled, no public paths | one new idle pod |
| R3 (cutover) | Maintenance window: freeze, final data copy, enable consumers, flip ingress, repoint `*_SERVICE_URL` of realtime/analytics (and forecasting if separate) | the actual switch |
| R4 | After 1-2 weeks stable: scale old services to 0, then delete their Jenkins jobs, filters, tokens, Kong blocks | cleanup |

Cutover runbook (R3), downtime target: a write freeze of about 10-20 minutes [A, depends on data size and shift pattern; pick a low-traffic window]:
1. Announce the window. Confirm a fresh backup (`pg_dump` of all 11 DBs) exists and restores.
2. Scale old core-set services to 0, or put them in read-only via env (realtime and analytics stay up and serve cached reads).
3. Run `copy-to-core.sh` for the final copy and the verifier (row counts + checksums). Abort if mismatched.
4. Flip: set `CORE_CONSUMERS_ENABLED=true` on the core; apply ingress path changes (new core Jenkinsfile paths in, old ones out); update `*_SERVICE_URL` for realtime and analytics to the core.
5. Smoke test with the existing `deploy/verify.sh` equivalent: login, `GET /agents`, create and publish a draft schedule, request and approve time off, check notifications, check realtime still shows adherence.
6. Watch logs and error rate for 1 hour. Keep the old pods defined but at 0 replicas.

Rollback within the first day: scale old services back up, reverse the ingress change, repoint URLs. Data written to `wfm_core` since cutover is lost unless the reverse-copy is run first (section 4.6). After about a day of real writes, rollback gets expensive, so decide go/no-go in the first hours.

Feature flags: the code already has an `admin` feature-flag store (`feature_flags`, flags exposed via `/internal/v1`) [V], but flags are not the right tool for the database flip. Use env flags (`CORE_CONSUMERS_ENABLED`, `CORE_INTERNAL_ROUTES=1`) instead.

Tests needed before R3 (several already exist; extend, do not rewrite):
1. **Schema parity test** (section 4.3 step 2), runs in CI against Postgres.
2. **Contract tests for `/internal/v1`** responses of the core vs the old services' fixtures. Realtime and analytics depend on these shapes. The existing `peers.client.ts` tests are the consumer side [V present].
3. Port the existing integration suites (`npm run test:integration` covers workforce, scheduling, agent-portal, analytics, forecasting [V]) to run against the core. Keep running old versions until R4.
4. Tenant isolation: `verify-tenant-rls` and `verify-tenant-transactions` CI scripts must pass on the core's single data source [V exist]. Add a test that one request cannot read another tenant's rows across modules.
5. Kafka replay test: produce the 7 consumed topics to a dev broker, assert the core's three consumers produce the same DB rows as the old ones.
6. Notification dry-run mode test (no double sends).
7. A rehearsal of the whole runbook on a staging copy of production data. Non-negotiable.

## 9. Phases (effort in working days, one developer, rough)

| # | Phase | Risk | Days | Notes |
|---|---|---|---|---|
| 0 | Prep: commit analytics WIP; reconcile the two remotes; get prod row counts, ingress config, Kafka lag baseline, ops access; confirm backups | Low | 1-2 | Gate for everything |
| 1 | Test hardening and shared extraction: `requireInternalKey` to shared-auth, schema-parity harness, contract fixtures for `/internal/v1`, gateway-route script update plan | Low | 3-4 | R0 |
| 2 | Scaffold `apps/core-service`: one app, one `DataSource`, module folders, lint boundary rule, health, config union with Zod. Move auth first (smallest, no deps), then admin, notification, vendor | Medium | 4-5 | Keep each module's tests green as moved |
| 3 | Move workforce, agent-portal, scheduling. Replace HTTP clients with facades (9 edges). Rename `ImportJob` classes. Keep `/internal/v1` for outside callers. Port integration tests | **High** (scheduling is 12k LOC, many tests, forecasting client still HTTP) | 6-9 | Biggest chunk |
| 3b | Optional: fold in forecasting (26 entities, 11.8k LOC, internal FKs) and replace the remaining clients. Merge `demand-import` use | Medium-High | 4-6 | If owner accepts section 3.2 |
| 4 | Baseline migration, `wfm_core`, copy and verify scripts, reverse-copy script; rehearse on a prod-data clone twice | **High** | 3-4 | Blocking |
| 5 | Deploy plumbing (R2): Jenkinsfile, secret, token, deploy filter, Kong, Vite, compose, `migrate-all.sh`, docs. Run dark in prod | Medium | 2-3 | Needs ops |
| 6 | **Cutover R3** and 1-2 weeks of watching | **High** (one-time) | 1 plus ops watch | Window, rollback ready |
| 7 | Cleanup (R4): delete old services, DBs (after retention), Jenkinsfiles, filters, Kong blocks, dead `*_SERVICE_URL` config, docs and `CLAUDE.md` update | Low | 2-3 | |
| 8 | Optional hardening: in-process event bus, FKs with orphan reports, rate limiting parity | Low-Med | 3-5 | After stabilisation |

Totals: about 22-32 working days without forecasting, 26-38 with. Biggest uncertainty is phase 3 (the scheduling test base) and ops lead time for Jenkins and secrets. The calendar will be longer than effort because of the freeze windows and the soak period.

## 10. Where the Kasuwa connector API fits

Not part of this consolidation, but the design must leave room for it. Verified: no API-key authentication exists. `admin-service` has an `api_keys` table, controller and repository, but no middleware verifies `x-api-key` (grep) [V]. `integration_configs` also exists in admin [V].

Proposal (additive, one route group):
- Module `modules/connector/` in the **core**, mounted at `/api/v1/connector/*`, versioned independently. It reads through the module facades, never repositories directly, which the consolidation makes cheap.
- Auth: API-key (`x-api-key`, hashed in `api_keys`, scoped per tenant plus scopes) validated by a new middleware, then the same `app.tenant_id` RLS context. A separate path from user JWT, so Kasuwa credentials cannot reach staff routes.
- Contents (minimal): agents and teams (read), schedules and published shifts (read), time-off (read, plus approve/deny maybe), adherence summary (aggregated from realtime or analytics through the core's internal route), webhooks outbound via the unconsumed Kafka topics (`agent.created/updated`, `timeoff.*`, `schedule.published`).
- Add an ingress path `/api/v1/connector` pointing at the core only. Keep `/internal/v1` private.
- Build it **after** cutover, or at the earliest in Phase 8. Building it first adds a second moving part to the riskiest release. Cross-reference `docs/PLATFORM-ARCHITECTURE.md` and its people-ownership decision (Kasuwa owns people; WFM standalone mode keeps its own agents), which determines whether the connector writes agents or only reads them.

## 11. Open questions for the owner

1. **Include forecasting in the core?** (section 3.2). My recommendation is yes, via one codebase, and optionally separate pod roles later.
2. Is a 10-20 minute write freeze acceptable, and when are WFM users least active (shift patterns)? Is a slightly longer one acceptable for a safer cutover?
3. Who controls Jenkins (`ogtl-build@dev` library), the k8s secrets and the `TOKENS` secret? Can they add `wfm-core-backend` quickly? This is the long pole.
4. Is production ingress really per-path Helm ingress with no Kong in front? (Inferred from Jenkinsfiles. Confirm.) What are the actual `*_SERVICE_URL` and `INTERNAL_API_KEY` values and shape in the prod secrets?
5. Real production size: rows per table, and are all 11 DBs on one Postgres cluster?
6. Is `ai-copilot` live or a stub? Fold into the core or park it?
7. Which remote is canonical for `ogt/main` deploys? Both local remotes point at `ogtlimited/Workforce-Management-v2-FE`, but `CLAUDE.md` says `origin` is `acexode/wfm`.
8. Is there a staging environment with production-like data for the rehearsal? If not, what can we clone safely?
9. Is the `desktop activity` module going to production soon? Its migrations and the collector are still moving, so decide whether it should be frozen during the cutover window.
10. Is the Kasuwa connector blocked on this, or can it wait until the core is stable (my assumption)?
11. Are 2 replicas of the core acceptable (consumers run in each replica, same group so they share partitions), or do you need the scheduler and consumers pinned to one pod? Any in-process timers or jobs in the merged services that assume a single instance? I only verified that realtime has an adherence job, and did not audit the others.
