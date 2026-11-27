-- W4-8: portal framework. External portal users are NOT tenant members: they live in portal_user, authenticate with
-- their own opaque session tokens and never receive a role, flag or programme grant.

-- Partner (standard object; table lives here because portal_user points at it).
create table partner (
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
  tier text not null default 'REGISTERED',
  status text not null default 'ACTIVE',
  region text,
  company_id uuid references company(id) on delete set null,
  lead_capacity integer,
  notes text,
  owner_id uuid references tenant_member(id) on delete set null
);
create index partner_list_idx on partner (tenant_id, created_at desc, id desc) where deleted_at is null;
create index partner_trash_idx on partner (tenant_id, deleted_at) where deleted_at is not null;
create index partner_prog_idx on partner (tenant_id, programme_id);
select kasuwa_enable_tenant_rls('partner'::regclass, true);

create table portal (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  kind text not null check (kind in ('customer', 'partner', 'bpo')),
  name text not null,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  status text not null default 'active' check (status in ('active', 'disabled')),
  -- tokens only (accent name, radius, logo url, welcome text): never raw CSS
  branding jsonb not null default '{}',
  custom_domain text,
  domain_status text not null default 'none' check (domain_status in ('none', 'pending', 'verified')),
  domain_token text,
  auth_settings jsonb not null default '{"password":true,"emailOtp":true}',
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug)
);
select kasuwa_enable_tenant_rls('portal'::regclass);
create unique index portal_domain_uq on portal (lower(custom_domain)) where custom_domain is not null;

-- Routing table for custom domains: no tenant_id on purpose, it is read before a tenant is known.
create table portal_domain_route (
  host text primary key,
  tenant_slug text not null,
  portal_slug text not null,
  created_at timestamptz not null default now()
);

create table portal_role (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  portal_id uuid not null references portal(id) on delete cascade,
  key text not null,
  label text not null,
  permissions text[] not null default '{}',
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  unique (portal_id, key)
);
select kasuwa_enable_tenant_rls('portal_role'::regclass);

create table portal_user (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  portal_id uuid not null references portal(id) on delete cascade,
  email text not null,
  name text not null default '',
  password_hash text,
  status text not null default 'invited' check (status in ('invited', 'active', 'disabled')),
  role_key text not null,
  person_id uuid references person(id) on delete set null,
  company_id uuid references company(id) on delete set null,
  partner_id uuid references partner(id) on delete set null,
  programme_ids uuid[] not null default '{}',
  locale text not null default 'en',
  failed_logins integer not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index portal_user_email_uq on portal_user (portal_id, lower(email));
create index portal_user_tenant_idx on portal_user (tenant_id, portal_id);
create index portal_user_company_idx on portal_user (company_id);
select kasuwa_enable_tenant_rls('portal_user'::regclass);

create table portal_invitation (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  portal_id uuid not null references portal(id) on delete cascade,
  portal_user_id uuid not null references portal_user(id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index portal_invitation_hash_idx on portal_invitation (token_hash);
select kasuwa_enable_tenant_rls('portal_invitation'::regclass);

create table portal_session (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  portal_user_id uuid not null references portal_user(id) on delete cascade,
  token_hash text not null,
  ip text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index portal_session_user_idx on portal_session (portal_user_id);
select kasuwa_enable_tenant_rls('portal_session'::regclass);

create table portal_otp (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  portal_user_id uuid not null references portal_user(id) on delete cascade,
  code_hash text not null,
  purpose text not null default 'login',
  attempts integer not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index portal_otp_user_idx on portal_otp (portal_user_id, created_at desc);
select kasuwa_enable_tenant_rls('portal_otp'::regclass);

-- Files uploaded by a portal user (ownership check before they can be attached to a ticket).
create table portal_file (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  portal_user_id uuid not null references portal_user(id) on delete cascade,
  file_id uuid not null,
  name text not null,
  created_at timestamptz not null default now()
);
create index portal_file_user_idx on portal_file (portal_user_id);
select kasuwa_enable_tenant_rls('portal_file'::regclass);
