-- W4-7: territories and fiscal calendars.

create table territory_model (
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
  description text,
  status text not null default 'PLANNING' check (status in ('PLANNING', 'ACTIVE', 'ARCHIVED')),
  activated_at timestamptz
);
select kasuwa_enable_tenant_rls('territory_model', true);

create unique index territory_model_one_active on territory_model (tenant_id) where status = 'ACTIVE' and deleted_at is null;

create table territory (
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
  description text,
  model_id uuid not null references territory_model(id) on delete cascade,
  parent_id uuid references territory(id) on delete set null,
  criteria jsonb not null default '{}'
);
select kasuwa_enable_tenant_rls('territory', true);

create index territory_model_idx on territory (model_id);

create table territory_assignment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  model_id uuid not null references territory_model(id) on delete cascade,
  territory_id uuid not null references territory(id) on delete cascade,
  object text not null,
  record_id uuid not null,
  source text not null default 'RULE' check (source in ('RULE', 'MANUAL')),
  created_at timestamptz not null default now(),
  unique (model_id, object, record_id, territory_id)
);
create index territory_assignment_record_idx on territory_assignment (object, record_id);
select kasuwa_enable_tenant_rls('territory_assignment');

create table territory_member (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  territory_id uuid not null references territory(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  role text not null default 'MEMBER',
  created_at timestamptz not null default now(),
  unique (territory_id, member_id)
);
select kasuwa_enable_tenant_rls('territory_member');

create table fiscal_calendar (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  kind text not null default 'STANDARD' check (kind in ('STANDARD', 'WEEKS', 'CUSTOM')),
  start_month int not null default 1 check (start_month between 1 and 12),
  pattern text,
  year_start date,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('fiscal_calendar');

create table fiscal_period (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  fiscal_year int not null,
  kind text not null check (kind in ('YEAR', 'QUARTER', 'PERIOD')),
  number int not null,
  name text not null,
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  unique (tenant_id, kind, fiscal_year, number)
);
create index fiscal_period_range_idx on fiscal_period (tenant_id, kind, starts_on);
select kasuwa_enable_tenant_rls('fiscal_period');
