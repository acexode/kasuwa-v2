-- W23-B: per-workspace switches for the three fixed forecast options, and a log that lets us score last week's call.

alter table forecast_setting
  add column allow_own_submission boolean not null default true,
  add column allow_adjustments boolean not null default true,
  add column show_quotas boolean not null default true;

-- Appended on every submission: what the member called (closed + commit) and had already closed at that moment.
create table forecast_submission_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  period_id uuid not null references fiscal_period(id) on delete cascade,
  member_id uuid not null,
  call_minor bigint not null,
  closed_minor bigint not null,
  submitted_at timestamptz not null default now()
);
create index forecast_submission_log_idx on forecast_submission_log (period_id, member_id, submitted_at desc);
select kasuwa_enable_tenant_rls('forecast_submission_log');
