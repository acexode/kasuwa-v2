-- W4-7: scoring, anomalies, warehouse sync, joined reports, mass transfer log.

create table score_config (
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  weights jsonb not null default '{}',
  grade_thresholds jsonb not null default '{"A":80,"B":60,"C":40}',
  updated_at timestamptz not null default now(),
  primary key (tenant_id, object)
);
select kasuwa_enable_tenant_rls('score_config');

create table record_score (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  record_id uuid not null,
  kind text not null check (kind in ('LEAD', 'DEAL', 'ACCOUNT')),
  score int not null check (score between 0 and 100),
  grade text not null,
  reasons jsonb not null default '[]',
  explanation text,
  model_version text not null default 'baseline-1',
  computed_at timestamptz not null default now(),
  unique (tenant_id, object, record_id)
);
create index record_score_rank_idx on record_score (tenant_id, object, score desc);
select kasuwa_enable_tenant_rls('record_score');

create table anomaly_alert (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null,
  severity text not null default 'WARN' check (severity in ('INFO', 'WARN', 'CRITICAL')),
  subject_member_id uuid references tenant_member(id) on delete set null,
  details jsonb not null default '{}',
  detected_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references tenant_member(id) on delete set null
);
create index anomaly_alert_idx on anomaly_alert (tenant_id, detected_at desc);
select kasuwa_enable_tenant_rls('anomaly_alert');

create table joined_report (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  definition jsonb not null,
  owner_member_id uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('joined_report');

create table mass_transfer_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  filter jsonb not null default '{}',
  owner_field text not null,
  from_owner_id uuid,
  to_owner_id uuid not null,
  matched int not null,
  transferred int not null,
  dry_run boolean not null default false,
  performed_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('mass_transfer_log');

create table warehouse_sync (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  driver text not null check (driver in ('postgres', 'bigquery', 'snowflake')),
  config_encrypted text not null,
  target_schema text not null default 'kasuwa',
  objects text[] not null default '{}',
  interval_minutes int not null default 1440 check (interval_minutes >= 5),
  is_active boolean not null default true,
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('warehouse_sync');

create table warehouse_sync_run (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  sync_id uuid not null references warehouse_sync(id) on delete cascade,
  status text not null check (status in ('SUCCESS', 'FAILED', 'PARTIAL')),
  rows_exported jsonb not null default '{}',
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
select kasuwa_enable_tenant_rls('warehouse_sync_run');

create table pipeline_snapshot (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  taken_at timestamptz not null default now(),
  open_amount_minor bigint not null,
  open_count int not null
);
create index pipeline_snapshot_idx on pipeline_snapshot (tenant_id, taken_at desc);
select kasuwa_enable_tenant_rls('pipeline_snapshot');
