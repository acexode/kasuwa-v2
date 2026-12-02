# Revenue insights (W4-7)

## Scoring (`SCORING_PORT`, provided)
Transparent weighted baseline (`scoring.logic.ts`): per kind (`LEAD`, `DEAL`, `ACCOUNT`) a list of features each yielding 0..1; score = 100 x sum(weight x value) / sum(weight). Every feature is stored as a reason (label, points, positive/negative). Tenants override weights and grade thresholds per object (`PUT /scoring/config/:object`).
- `POST /records/:object/:id/score` computes, stores and asks the AI gateway (`AiGateway.complete`, purpose `revenue.score_explanation`, fast tier) for a two-sentence explanation grounded on the reasons. If AI is off, over limit or fails, a deterministic explanation is stored instead. Bulk rescoring (`/scoring/:object/rescore`, nightly cron) never calls the LLM.
- Objects mapped today: `lead` (LEAD), `opportunity` (DEAL), `company` (ACCOUNT). Lead field names are read leniently (`emails|email`, `phones|phone`, `companyName|company`, `source`, `rating`), so W4-1's lead object scores without changes.
- `GET /records/:object/:id/suggestions` returns next-best actions (rules over the record and its score).

Port: token `SCORING_PORT` (`ports.ts`), `getScore(ctx, object, id): Promise<{ object, recordId, kind, score, grade, computedAt } | null>`. `null` = unscored or not visible to the caller (a score is only returned if the record is readable). W4-1 and W4-4 inject it; wave 5 binds.

## Anomalies
`AnomalyService.scan` (hourly cron per tenant, `POST /anomalies/scan`): `PIPELINE_DROP` (open pipeline down >= 20% against a snapshot about 7 days old; snapshots are taken on every scan), `MASS_EXPORT` (>= 5,000 rows or 5 jobs per member in 24h, from `export_job`), `OFF_HOURS_ACCESS` (`auth.login` audit events outside 06:00-22:00 Africa/Lagos). One alert per kind/subject/day; revenue admins are notified (`anomaly.*` types).

## Natural-language reports
`POST /insights/translate|ask`. The LLM sees only names and types of fields the caller can read and must answer with a JSON definition; the answer is validated against that metadata (unknown or hidden fields reject it). On failure a rule-based parser handles "deals won last quarter by region" shapes. `ask` also runs the chart through `ChartService`.

## Data quality and mass transfer
Completeness (required fields weigh double) and validity (email, phone, URL, number, date, whitespace) per record and per object (up to 5,000 records), stale-record report (`/data-quality/stale/:object`), and `POST /data-quality/transfer` (REVENUE_ADMIN): bulk owner change by filter and/or current owner with `dryRun`. Each update goes through the records layer (permissions, hooks, audit) and failures are reported per record. An unscoped transfer is rejected.

## Warehouse sync (P1)
`/warehouse-syncs` (REVENUE_ADMIN): scheduled full export of objects into `<schema>.<object>` tables through a `WarehouseDriver` (`replaceTable` swaps atomically). Postgres, BigQuery (service-account JWT + load job with WRITE_TRUNCATE) and Snowflake (session login + staging table swap) are implemented over REST, no extra dependencies. Connection settings are AES-GCM encrypted and never returned. Exports use a system context (an admin approved the sync).
