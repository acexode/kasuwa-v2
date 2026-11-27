-- S0 foundation: RLS helpers, tenancy, identity, sessions, signing keys, idempotency, outbox.
-- Runs as kasuwa_owner. kasuwa_app gets DML through default privileges set by `db:create`.

-- ---------------------------------------------------------------------------
-- RLS helpers. Every tenant table is protected by calling kasuwa_enable_tenant_rls().
-- ---------------------------------------------------------------------------
create function kasuwa_current_tenant() returns uuid language sql stable as
$$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create function kasuwa_current_user() returns uuid language sql stable as
$$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

-- app.programme_ids is '*' (tenant-wide) or a postgres array literal '{uuid,uuid}'.
create function kasuwa_programme_visible(pid uuid) returns boolean language sql stable as
$$
  select case
    when pid is null then true
    when coalesce(current_setting('app.programme_ids', true), '') = '*' then true
    else pid::text = any (string_to_array(trim(both '{}' from coalesce(current_setting('app.programme_ids', true), '')), ','))
  end
$$;

-- Standard policy (docs/ARCHITECTURE.md section 4). Idempotent.
create function kasuwa_enable_tenant_rls(
  tbl regclass,
  programme_scoped boolean default false,
  programme_col text default 'programme_id',
  force_rls boolean default true
) returns void language plpgsql as
$$
declare
  predicate text := 'tenant_id = kasuwa_current_tenant()';
begin
  if programme_scoped then
    predicate := predicate || format(' and kasuwa_programme_visible(%I)', programme_col);
  end if;
  execute format('alter table %s enable row level security', tbl);
  if force_rls then
    execute format('alter table %s force row level security', tbl);
  end if;
  execute format('drop policy if exists tenant_isolation on %s', tbl);
  execute format('create policy tenant_isolation on %s using (%s) with check (%s)', tbl, predicate, predicate);
end
$$;

-- ---------------------------------------------------------------------------
-- Global tables (no tenant RLS): tenant, user, session, signing_key
-- ---------------------------------------------------------------------------
create table tenant (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text not null,
  region text not null default 'za',
  default_locale text not null default 'en',
  default_currency text not null default 'NGN',
  default_time_zone text not null default 'Africa/Lagos',
  status text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table "user" (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  name text not null default '',
  locale text not null default 'en',
  time_zone text not null default 'Africa/Lagos',
  email_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index user_email_lower_idx on "user" (lower(email));

create table session (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references "user"(id) on delete cascade,
  refresh_token_hash text not null,
  prev_refresh_token_hash text,
  rotated_at timestamptz,
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoke_reason text
);
create index session_user_idx on session (user_id) where revoked_at is null;
create index session_refresh_idx on session (refresh_token_hash);
create index session_prev_refresh_idx on session (prev_refresh_token_hash);

create table signing_key (
  id uuid primary key default gen_random_uuid(),
  kid text not null unique,
  alg text not null default 'ES256',
  public_jwk jsonb not null,
  private_jwk_enc text not null,
  created_at timestamptz not null default now(),
  retired_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Tenancy: tenant -> business_unit -> programme -> team -> user
-- ---------------------------------------------------------------------------
create table business_unit (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index business_unit_tenant_idx on business_unit (tenant_id);
select kasuwa_enable_tenant_rls('business_unit');

create table programme (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  business_unit_id uuid not null references business_unit(id),
  name text not null,
  slug text not null,
  is_default boolean not null default false,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug)
);
create unique index programme_one_default_idx on programme (tenant_id) where is_default;
-- A programme row is itself only visible to people in it.
select kasuwa_enable_tenant_rls('programme', true, 'id');

create table team (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index team_tenant_idx on team (tenant_id, programme_id);
select kasuwa_enable_tenant_rls('team', true);

create table tenant_member (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  user_id uuid not null references "user"(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'invited', 'suspended')),
  joined_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);
create index tenant_member_user_idx on tenant_member (user_id);
select kasuwa_enable_tenant_rls('tenant_member');
-- A user can list their own memberships before a tenant is selected (login, tenant switcher).
create policy member_self_read on tenant_member for select using (user_id = kasuwa_current_user());

create table programme_member (
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid not null references programme(id) on delete cascade,
  user_id uuid not null references "user"(id) on delete cascade,
  skills text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (programme_id, user_id)
);
create index programme_member_user_idx on programme_member (tenant_id, user_id);
select kasuwa_enable_tenant_rls('programme_member');

create table team_member (
  tenant_id uuid not null references tenant(id) on delete cascade,
  team_id uuid not null references team(id) on delete cascade,
  user_id uuid not null references "user"(id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'lead')),
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
select kasuwa_enable_tenant_rls('team_member');

-- ---------------------------------------------------------------------------
-- Request plumbing: idempotency keys and the event outbox
-- ---------------------------------------------------------------------------
create table idempotency_key (
  tenant_id uuid not null references tenant(id) on delete cascade,
  key text not null,
  user_id uuid not null,
  request_hash text not null,
  response_status integer not null,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (tenant_id, key)
);
create index idempotency_key_created_idx on idempotency_key (created_at);
select kasuwa_enable_tenant_rls('idempotency_key');

create table outbox_event (
  id uuid primary key,
  tenant_id uuid not null references tenant(id) on delete cascade,
  type text not null,
  object text,
  record_id uuid,
  payload jsonb not null default '{}',
  actor jsonb not null,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz
);
create index outbox_event_pending_idx on outbox_event (created_at) where dispatched_at is null;
-- Not FORCE: the dispatcher reads across tenants as the table owner. The app role is still tenant-isolated.
select kasuwa_enable_tenant_rls('outbox_event', false, 'programme_id', false);
