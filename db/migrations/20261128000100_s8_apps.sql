-- S8 apps platform: registry (global), per-tenant installations, lifecycle jobs, variables, KV, logs, marketplace.

-- ---------------------------------------------------------------------------
-- Global: registry and marketplace (no tenant RLS; access rules live in the service layer).
-- ---------------------------------------------------------------------------
create table app_registration (
  id uuid primary key default gen_random_uuid(),
  universal_id uuid not null unique,
  slug text not null unique check (slug ~ '^[a-z][a-z0-9-]{1,62}$'),
  name text not null,
  description text not null default '',
  source_type text not null check (source_type in ('npm', 'tarball', 'local', 'bundled')),
  source_ref text,
  latest_version text,
  -- Developer registrations belong to a tenant; bundled/npm ones have none.
  owner_tenant_id uuid references tenant(id) on delete set null,
  is_public boolean not null default false,
  is_featured boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index app_registration_owner_idx on app_registration (owner_tenant_id);

create table app_version (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references app_registration(id) on delete cascade,
  version text not null,
  manifest jsonb not null,
  manifest_hash text not null,
  created_at timestamptz not null default now(),
  unique (registration_id, version)
);

-- Operator-set values for manifest `serverVariables`, encrypted.
create table app_server_variable (
  registration_id uuid not null references app_registration(id) on delete cascade,
  key text not null,
  value_enc text not null,
  primary key (registration_id, key)
);

create table marketplace_listing (
  slug text primary key,
  name text not null,
  description text not null default '',
  source text not null check (source in ('npm', 'bundled')),
  version text,
  author text,
  icon text,
  category text,
  homepage text,
  is_featured boolean not null default false,
  billing jsonb not null default '{"model":"free"}',
  registration_id uuid references app_registration(id) on delete set null,
  synced_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Tenant: installations
-- ---------------------------------------------------------------------------
create table app_installation (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  registration_id uuid not null references app_registration(id),
  app_universal_id uuid not null,
  slug text not null,
  version text not null,
  status text not null default 'pending' check (status in ('pending', 'installing', 'installed', 'upgrading', 'uninstalling', 'uninstalled', 'failed')),
  error text,
  -- The manifest as last applied; the next apply diffs against it.
  manifest jsonb,
  role_id uuid references role(id) on delete set null,
  health jsonb,
  installed_by uuid,
  installed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, registration_id)
);
create index app_installation_tenant_idx on app_installation (tenant_id, status);
select kasuwa_enable_tenant_rls('app_installation');

create table app_job (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  installation_id uuid not null references app_installation(id) on delete cascade,
  kind text not null check (kind in ('install', 'upgrade', 'uninstall', 'apply')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  from_version text,
  to_version text,
  params jsonb not null default '{}',
  diff jsonb,
  error text,
  requested_by uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index app_job_installation_idx on app_job (tenant_id, installation_id, created_at desc);
select kasuwa_enable_tenant_rls('app_job');

-- Every manifest item applied to a tenant, with the id of the metadata row it produced (if any).
create table app_installed_item (
  tenant_id uuid not null references tenant(id) on delete cascade,
  installation_id uuid not null references app_installation(id) on delete cascade,
  collection text not null,
  universal_id uuid not null,
  ref_id uuid,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (installation_id, collection, universal_id)
);
create index app_installed_item_collection_idx on app_installed_item (tenant_id, collection);
select kasuwa_enable_tenant_rls('app_installed_item');

-- App variables. user_id is the all-zero uuid for workspace scope.
create table app_variable (
  tenant_id uuid not null references tenant(id) on delete cascade,
  installation_id uuid not null references app_installation(id) on delete cascade,
  key text not null,
  user_id uuid not null default '00000000-0000-0000-0000-000000000000',
  value_enc text not null,
  is_secret boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (installation_id, key, user_id)
);
select kasuwa_enable_tenant_rls('app_variable');

create table app_kv (
  tenant_id uuid not null references tenant(id) on delete cascade,
  installation_id uuid not null references app_installation(id) on delete cascade,
  key text not null,
  value jsonb not null,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (installation_id, key)
);
select kasuwa_enable_tenant_rls('app_kv');

create table app_function_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  installation_id uuid not null references app_installation(id) on delete cascade,
  function_name text not null,
  invocation_id uuid not null,
  trigger text not null,
  status text not null check (status in ('ok', 'error', 'timeout')),
  duration_ms integer not null default 0,
  logs jsonb not null default '[]',
  result jsonb,
  error text,
  created_at timestamptz not null default now()
);
create index app_function_log_idx on app_function_log (tenant_id, installation_id, created_at desc);
select kasuwa_enable_tenant_rls('app_function_log');

-- Credits charged by metered apps; S7 aggregates these into usage.
create table app_credit_charge (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  installation_id uuid not null references app_installation(id) on delete cascade,
  units numeric not null check (units > 0),
  reason text,
  created_at timestamptz not null default now()
);
create index app_credit_charge_idx on app_credit_charge (tenant_id, installation_id, created_at desc);
select kasuwa_enable_tenant_rls('app_credit_charge');
