-- W23-D: portal callbacks, AI fallback + workspace keys + skill scope + tool approval, booking WhatsApp,
-- opt-in requests and encryption key rotation.

-- AI: fall back to another model when the main one fails; per-workspace provider keys (encrypted with the secret box).
alter table ai_settings
  add column fallback_enabled boolean not null default false,
  add column provider_keys jsonb not null default '{}'::jsonb;

-- Skills can be limited to roles and/or teams (empty = everyone).
alter table ai_skill
  add column allowed_role_ids uuid[] not null default '{}',
  add column allowed_team_ids uuid[] not null default '{}';

-- Per-tool approval: default follows the tool, always/never override it for the workspace.
alter table ai_tool_setting
  add column approval text not null default 'default' check (approval in ('default', 'always', 'never'));

-- Booking pages: WhatsApp confirmation and 1-hour reminder.
alter table booking_page add column whatsapp_enabled boolean not null default false;
alter table booking
  add column guest_phone text,
  add column reminder_sent_at timestamptz,
  add column whatsapp_status text;
create index booking_reminder_idx on booking (starts_at) where status = 'confirmed' and reminder_sent_at is null and guest_phone is not null;

-- Portal: support callback requests from customers.
create table portal_callback_request (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  portal_id uuid not null references portal(id) on delete cascade,
  portal_user_id uuid not null references portal_user(id) on delete cascade,
  person_id uuid,
  company_id uuid,
  phone text not null,
  preferred_at timestamptz,
  topic text,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now()
);
create index portal_callback_portal_idx on portal_callback_request (portal_id, created_at desc);
select kasuwa_enable_tenant_rls('portal_callback_request');

-- Compliance: double opt-in requests. The token is stored hashed; the confirm link carries tenant id + secret.
create table optin_request (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null,
  channel text not null check (channel in ('EMAIL', 'SMS', 'WHATSAPP')),
  purpose text not null default 'marketing',
  address text not null,
  token_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'expired', 'failed')),
  error text,
  requested_by uuid,
  sent_at timestamptz,
  confirmed_at timestamptz,
  confirm_ip text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index optin_request_person_idx on optin_request (tenant_id, person_id, channel, created_at desc);
create unique index optin_request_token_idx on optin_request (token_hash);
select kasuwa_enable_tenant_rls('optin_request');

-- Encryption key rotation: the old data key stays readable until every value is re-encrypted.
alter table tenant_data_key
  add column previous_wrapped_key text,
  add column key_version integer not null default 1;

create table encryption_key_rotation (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  from_version integer not null,
  to_version integer not null,
  total integer not null default 0,
  processed integer not null default 0,
  error text,
  started_by uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index encryption_key_rotation_one_running on encryption_key_rotation (tenant_id) where status = 'running';
select kasuwa_enable_tenant_rls('encryption_key_rotation');
