-- S7: usage events, credits, limits.
create table usage_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null,
  subject_type text not null default 'tenant',
  subject_id uuid,
  member_id uuid,
  quantity numeric not null,
  credits numeric not null default 0,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index usage_event_tenant_idx on usage_event (tenant_id, created_at desc);
create index usage_event_kind_idx on usage_event (tenant_id, kind, created_at desc);
select kasuwa_enable_tenant_rls('usage_event');

create table usage_rollup (
  tenant_id uuid not null references tenant(id) on delete cascade,
  day date not null,
  kind text not null,
  member_id uuid not null default '00000000-0000-0000-0000-000000000000',
  quantity numeric not null default 0,
  credits numeric not null default 0,
  events integer not null default 0,
  primary key (tenant_id, day, kind, member_id)
);
select kasuwa_enable_tenant_rls('usage_rollup');

-- One row per tenant: rate table (kind -> credits per unit), rollover cap, currency and price.
create table usage_config (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  rate_table jsonb not null default '{}',
  rollover_cap numeric,
  currency text not null default 'NGN',
  credit_price_minor numeric not null default 100,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('usage_config');

create table credit_grant (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('trial', 'topup', 'compensation', 'plan', 'rollover')),
  amount numeric not null check (amount > 0),
  remaining numeric not null check (remaining >= 0),
  expires_at timestamptz,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index credit_grant_tenant_idx on credit_grant (tenant_id, created_at);
select kasuwa_enable_tenant_rls('credit_grant');

create table credit_allowance (
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null,
  period text not null default 'month' check (period in ('day', 'week', 'month')),
  amount numeric not null,
  primary key (tenant_id, member_id)
);
select kasuwa_enable_tenant_rls('credit_allowance');

create table usage_limit (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('rate', 'quota', 'stock')),
  metric text not null,
  subject_type text not null check (subject_type in ('tenant', 'member', 'api_key', 'agent', 'workflow', 'logic_function')),
  subject_id uuid,
  window_unit text check (window_unit in ('second', 'minute', 'hour', 'day', 'week', 'month', 'billing_period')),
  window_size integer not null default 1,
  max_value numeric not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index usage_limit_lookup_idx on usage_limit (tenant_id, metric) where enabled;
select kasuwa_enable_tenant_rls('usage_limit');

create table usage_limit_override (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  limit_id uuid not null references usage_limit(id) on delete cascade,
  subject_id uuid,
  max_value numeric not null,
  expires_at timestamptz not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index usage_limit_override_idx on usage_limit_override (limit_id, expires_at);
select kasuwa_enable_tenant_rls('usage_limit_override');
