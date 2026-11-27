-- W4-7: forecasting and quotas.

create table forecast_setting (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  stage_map jsonb not null default '{}',
  amount_field text not null default 'amount',
  date_field text not null default 'closeDate',
  owner_field text not null default 'ownerId',
  period_kind text not null default 'QUARTER' check (period_kind in ('QUARTER', 'PERIOD')),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('forecast_setting');

create table quota (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  position double precision not null default 0,
  created_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  updated_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  custom jsonb not null default '{}',
  name text not null default '',
  owner_type text not null default 'USER' check (owner_type in ('USER', 'TEAM', 'TERRITORY')),
  owner_id uuid references tenant_member(id) on delete cascade,
  role_id uuid,
  territory_id uuid references territory(id) on delete cascade,
  period_id uuid not null references fiscal_period(id) on delete cascade,
  amount_minor bigint not null default 0,
  currency_code text not null default 'NGN'
);
select kasuwa_enable_tenant_rls('quota', true);

create index quota_period_idx on quota (period_id);

create table forecast_adjustment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  period_id uuid not null references fiscal_period(id) on delete cascade,
  subject_member_id uuid not null references tenant_member(id) on delete cascade,
  category text not null,
  previous_minor bigint not null,
  amount_minor bigint not null,
  note text,
  adjusted_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now()
);
create index forecast_adjustment_idx on forecast_adjustment (period_id, subject_member_id, category, created_at desc);
select kasuwa_enable_tenant_rls('forecast_adjustment');
