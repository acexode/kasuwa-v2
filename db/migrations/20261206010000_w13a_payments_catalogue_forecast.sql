-- W13-A: payer details on payments, billing period on products, forecast submissions, remembered payer names.
alter table payment add column payer_name text;
alter table payment add column narration text;
alter table product add column billing_period text not null default 'ONE_OFF';

-- A payer name an accountant matched once, so the next transfer from it is suggested for the same account.
create table payment_payer_alias (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  alias text not null,
  company_id uuid not null references company(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index payment_payer_alias_uq on payment_payer_alias (tenant_id, alias);
select kasuwa_enable_tenant_rls('payment_payer_alias');

-- One row when a rep (or manager, for the team) submits their forecast for a fiscal period.
create table forecast_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  period_id uuid not null references fiscal_period(id) on delete cascade,
  member_id uuid not null,
  submitted_by uuid,
  submitted_at timestamptz not null default now()
);
create unique index forecast_submission_uq on forecast_submission (tenant_id, period_id, member_id);
select kasuwa_enable_tenant_rls('forecast_submission');
