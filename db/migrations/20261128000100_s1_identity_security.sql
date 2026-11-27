-- S1: identity, sessions, 2FA, invitations, API keys, SSO, tenant security settings.

alter table "user"
  add column password_changed_at timestamptz not null default now(),
  add column phone text;

alter table session
  add column scope_tenant_id uuid references tenant(id) on delete cascade,
  add column mfa_verified_at timestamptz,
  add column auth_method text not null default 'password',
  add column impersonator_user_id uuid references "user"(id),
  add column impersonation_expires_at timestamptz;

alter table tenant_member
  add column attributes jsonb not null default '{}',
  add column deactivated_at timestamptz;

-- ---------------------------------------------------------------------------
-- Global per-user tables (no tenant RLS; only touched by auth services)
-- ---------------------------------------------------------------------------
create table user_totp (
  user_id uuid primary key references "user"(id) on delete cascade,
  secret_enc text not null,
  confirmed_at timestamptz,
  -- Highest accepted time-step: a code at or below it is a replay.
  last_counter bigint not null default 0,
  created_at timestamptz not null default now()
);

create table user_backup_code (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references "user"(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index user_backup_code_user_idx on user_backup_code (user_id);

create table user_passkey (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references "user"(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  name text not null default 'Passkey',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index user_passkey_user_idx on user_passkey (user_id);

-- Short-lived challenges for WebAuthn ceremonies and SMS codes.
create table auth_challenge (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references "user"(id) on delete cascade,
  kind text not null check (kind in ('webauthn_register', 'webauthn_login', 'sms_otp', 'login_2fa')),
  challenge text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index auth_challenge_user_idx on auth_challenge (user_id, kind);

create table password_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references "user"(id) on delete cascade,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create index password_history_user_idx on password_history (user_id, created_at desc);

-- Lockout state keyed by lower(email) so it also covers unknown accounts.
create table login_lockout (
  email_key text primary key,
  failures integer not null default 0,
  last_failed_at timestamptz,
  locked_until timestamptz
);

create table login_attempt (
  id uuid primary key default gen_random_uuid(),
  email_key text not null,
  scope_tenant_id uuid,
  ip text,
  user_agent text,
  success boolean not null,
  reason text,
  created_at timestamptz not null default now()
);
create index login_attempt_email_idx on login_attempt (email_key, created_at desc);

-- ---------------------------------------------------------------------------
-- Tenant security settings (one row per tenant)
-- ---------------------------------------------------------------------------
create table tenant_security_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  require_2fa boolean not null default false,
  session_idle_timeout_minutes integer check (session_idle_timeout_minutes is null or session_idle_timeout_minutes > 0),
  session_absolute_lifetime_hours integer check (session_absolute_lifetime_hours is null or session_absolute_lifetime_hours > 0),
  password_min_length integer not null default 10 check (password_min_length between 8 and 128),
  password_require_upper boolean not null default false,
  password_require_lower boolean not null default false,
  password_require_digit boolean not null default false,
  password_require_symbol boolean not null default false,
  password_history_count integer not null default 5 check (password_history_count between 0 and 24),
  password_expiry_days integer check (password_expiry_days is null or password_expiry_days > 0),
  ip_allowlist text[] not null default '{}',
  ip_bypass_member_ids uuid[] not null default '{}',
  public_invite_enabled boolean not null default false,
  public_invite_token text,
  public_invite_role_id uuid references role(id) on delete set null,
  impersonation_enabled boolean not null default false,
  sso_required boolean not null default false,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('tenant_security_settings');

create table invitation (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  email text not null,
  role_id uuid not null references role(id) on delete cascade,
  token_hash text not null unique,
  invited_by uuid not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  last_sent_at timestamptz not null default now(),
  send_count integer not null default 1,
  created_at timestamptz not null default now()
);
create index invitation_tenant_idx on invitation (tenant_id, status);
create unique index invitation_pending_email_idx on invitation (tenant_id, lower(email)) where status = 'pending';
select kasuwa_enable_tenant_rls('invitation');

create table approved_access_domain (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  domain text not null check (domain = lower(domain) and domain like '%.%'),
  verification_token_hash text not null,
  verified_at timestamptz,
  default_role_id uuid references role(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, domain)
);
select kasuwa_enable_tenant_rls('approved_access_domain');

create table api_key (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  role_id uuid not null references role(id) on delete cascade,
  prefix text not null unique,
  secret_hash text not null,
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index api_key_tenant_idx on api_key (tenant_id);
select kasuwa_enable_tenant_rls('api_key');

-- Auth runs before a tenant is known, so key lookup by prefix goes through this definer function.
create function kasuwa_api_key_lookup(p_prefix text)
returns table (id uuid, tenant_id uuid, role_id uuid, secret_hash text, expires_at timestamptz, revoked_at timestamptz)
language sql stable security definer set search_path = public as
$$ select k.id, k.tenant_id, k.role_id, k.secret_hash, k.expires_at, k.revoked_at from api_key k where k.prefix = p_prefix $$;
revoke all on function kasuwa_api_key_lookup(text) from public;
grant execute on function kasuwa_api_key_lookup(text) to kasuwa_app;

-- Invitation and public-link acceptance also happen before a tenant is chosen.
create function kasuwa_invitation_lookup(p_token_hash text)
returns table (id uuid, tenant_id uuid, email text, role_id uuid, status text, expires_at timestamptz)
language sql stable security definer set search_path = public as
$$ select i.id, i.tenant_id, i.email, i.role_id, i.status, i.expires_at from invitation i where i.token_hash = p_token_hash $$;
revoke all on function kasuwa_invitation_lookup(text) from public;
grant execute on function kasuwa_invitation_lookup(text) to kasuwa_app;

create function kasuwa_public_invite_lookup(p_token text)
returns table (tenant_id uuid, role_id uuid)
language sql stable security definer set search_path = public as
$$ select s.tenant_id, s.public_invite_role_id from tenant_security_settings s
   where s.public_invite_enabled and s.public_invite_token = p_token and s.public_invite_role_id is not null $$;
revoke all on function kasuwa_public_invite_lookup(text) from public;
grant execute on function kasuwa_public_invite_lookup(text) to kasuwa_app;

create function kasuwa_approved_domain_lookup(p_domain text)
returns table (tenant_id uuid, default_role_id uuid)
language sql stable security definer set search_path = public as
$$ select d.tenant_id, d.default_role_id from approved_access_domain d where d.domain = lower(p_domain) and d.verified_at is not null $$;
revoke all on function kasuwa_approved_domain_lookup(text) from public;
grant execute on function kasuwa_approved_domain_lookup(text) to kasuwa_app;

-- SSO
create table sso_provider (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('saml', 'oidc')),
  name text not null,
  domains text[] not null default '{}',
  -- saml: { entryPoint, issuer, idpCert, metadataXml? }  oidc: { issuerUrl, clientId, clientSecretEnc, scopes }
  config jsonb not null default '{}',
  default_role_id uuid references role(id) on delete set null,
  jit_enabled boolean not null default true,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sso_provider_tenant_idx on sso_provider (tenant_id);
select kasuwa_enable_tenant_rls('sso_provider');

create function kasuwa_sso_discover(p_domain text)
returns table (id uuid, tenant_id uuid, tenant_slug text, kind text, name text)
language sql stable security definer set search_path = public as
$$ select p.id, p.tenant_id, t.slug, p.kind, p.name from sso_provider p join tenant t on t.id = p.tenant_id
   where p.enabled and lower(p_domain) = any (p.domains) $$;
revoke all on function kasuwa_sso_discover(text) from public;
grant execute on function kasuwa_sso_discover(text) to kasuwa_app;

create function kasuwa_sso_provider_tenant(p_id uuid)
returns table (tenant_id uuid)
language sql stable security definer set search_path = public as
$$ select p.tenant_id from sso_provider p where p.id = p_id and p.enabled $$;
revoke all on function kasuwa_sso_provider_tenant(uuid) from public;
grant execute on function kasuwa_sso_provider_tenant(uuid) to kasuwa_app;

-- Impersonation audit trail (events also go through the outbox).
create table impersonation_session (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  impersonator_user_id uuid not null,
  target_user_id uuid not null,
  reason text,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz
);
select kasuwa_enable_tenant_rls('impersonation_session');

-- Workspace custom domain (TLS provisioning is a stub).
create table custom_domain (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  domain text not null unique,
  verification_token text not null,
  verified_at timestamptz,
  tls_status text not null default 'pending' check (tls_status in ('pending', 'issued', 'failed')),
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('custom_domain');

-- The SECURITY DEFINER lookup functions above run as the table owner, which FORCE RLS would otherwise filter to nothing
-- (no tenant is known yet). These policies apply to the owner role only; kasuwa_app is unaffected.
create policy owner_lookup on api_key for select to kasuwa_owner using (true);
create policy owner_lookup on invitation for select to kasuwa_owner using (true);
create policy owner_lookup on approved_access_domain for select to kasuwa_owner using (true);
create policy owner_lookup on sso_provider for select to kasuwa_owner using (true);
create policy owner_lookup on tenant_security_settings for select to kasuwa_owner using (true);
