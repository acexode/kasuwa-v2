-- W4-7: gamification.

create table badge (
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
  icon text,
  rule jsonb not null default '{}',
  is_active boolean not null default true
);
select kasuwa_enable_tenant_rls('badge', true);

create table contest (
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
  metric text not null default 'won_amount',
  starts_at timestamptz,
  ends_at timestamptz,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'ACTIVE', 'FINISHED')),
  winners jsonb
);
select kasuwa_enable_tenant_rls('contest', true);

create table badge_award (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  badge_id uuid not null references badge(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  context jsonb not null default '{}',
  awarded_at timestamptz not null default now(),
  unique (badge_id, member_id)
);
select kasuwa_enable_tenant_rls('badge_award');

create table gamification_target (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid references tenant_member(id) on delete cascade,
  metric text not null,
  target_value numeric not null check (target_value > 0),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('gamification_target');
