-- S6: connected accounts, messaging, blocklist, templates, sending domains.
-- Every table is tenant-scoped with the standard RLS policy.

create table connected_account (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  -- null owner = tenant-scoped account (shared inbox, company-wide calendar)
  owner_member_id uuid references tenant_member(id) on delete cascade,
  provider text not null check (provider in ('google', 'microsoft', 'imap_smtp_caldav', 'inbound')),
  handle text not null,
  display_name text,
  aliases text[] not null default '{}',
  scopes text[] not null default '{}',
  access_token_enc text,
  refresh_token_enc text,
  token_expires_at timestamptz,
  -- imap/smtp/caldav host, port, user and password, encrypted as one blob
  connection_params_enc text,
  auth_failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index connected_account_uniq on connected_account (tenant_id, provider, lower(handle), coalesce(owner_member_id, '00000000-0000-0000-0000-000000000000'));
select kasuwa_enable_tenant_rls('connected_account');

create table message_channel (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  connected_account_id uuid not null references connected_account(id) on delete cascade,
  type text not null default 'email' check (type in ('email', 'shared_inbox')),
  handle text not null,
  visibility text not null default 'share_everything' check (visibility in ('metadata', 'subject', 'share_everything')),
  contact_auto_creation text not null default 'sent_and_received' check (contact_auto_creation in ('sent_and_received', 'sent', 'none')),
  exclude_non_professional boolean not null default true,
  exclude_groups boolean not null default true,
  exclude_bulk boolean not null default true,
  folder_policy text not null default 'all' check (folder_policy in ('all', 'selected')),
  writeback_enabled boolean not null default true,
  is_sync_enabled boolean not null default true,
  sync_stage text not null default 'pending' check (sync_stage in ('pending', 'list_fetch', 'import', 'idle', 'failed')),
  sync_cursor text,
  sync_stage_started_at timestamptz,
  failed_attempts integer not null default 0,
  throttle_until timestamptz,
  sync_error text,
  last_synced_at timestamptz,
  push_subscription_id text,
  push_expires_at timestamptz,
  -- shared inbox: the per-channel inbound address
  inbound_address text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, connected_account_id, handle)
);
create unique index message_channel_inbound_idx on message_channel (lower(inbound_address)) where inbound_address is not null;
select kasuwa_enable_tenant_rls('message_channel');

create table message_folder (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel_id uuid not null references message_channel(id) on delete cascade,
  external_id text not null,
  name text not null,
  role text,
  is_synced boolean not null default true,
  sync_cursor text,
  unique (channel_id, external_id)
);
select kasuwa_enable_tenant_rls('message_folder');

create table message_thread (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  subject text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('message_thread');

create table message (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  thread_id uuid not null references message_thread(id) on delete cascade,
  header_message_id text,
  in_reply_to text,
  refs text[] not null default '{}',
  subject text,
  body_text text,
  body_html text,
  snippet text,
  from_email text,
  sent_at timestamptz not null default now(),
  has_attachments boolean not null default false,
  attachments jsonb not null default '[]',
  tracking_token text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index message_thread_idx on message (tenant_id, thread_id, sent_at);
create index message_header_idx on message (tenant_id, header_message_id);
select kasuwa_enable_tenant_rls('message');

-- A message can be visible through several channels (two connected users on one conversation);
-- visibility is a property of the channel, so reads join through here.
create table message_channel_association (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel_id uuid not null references message_channel(id) on delete cascade,
  message_id uuid not null references message(id) on delete cascade,
  folder_id uuid references message_folder(id) on delete set null,
  provider_message_id text not null,
  provider_thread_id text,
  direction text not null check (direction in ('incoming', 'outgoing')),
  is_read boolean not null default false,
  is_archived boolean not null default false,
  writeback_pending boolean not null default false,
  unique (channel_id, provider_message_id)
);
create index mca_message_idx on message_channel_association (message_id);
select kasuwa_enable_tenant_rls('message_channel_association');

create table message_participant (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  message_id uuid not null references message(id) on delete cascade,
  role text not null check (role in ('from', 'to', 'cc', 'bcc')),
  email text not null,
  display_name text,
  person_id uuid references person(id) on delete set null,
  member_id uuid references tenant_member(id) on delete set null
);
create index mp_message_idx on message_participant (message_id);
create index mp_email_idx on message_participant (tenant_id, lower(email));
create index mp_person_idx on message_participant (person_id);
select kasuwa_enable_tenant_rls('message_participant');

create table blocklist_entry (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  -- null member = tenant-wide
  member_id uuid references tenant_member(id) on delete cascade,
  kind text not null check (kind in ('email', 'domain')),
  value text not null,
  created_at timestamptz not null default now()
);
create unique index blocklist_uniq on blocklist_entry (tenant_id, coalesce(member_id, '00000000-0000-0000-0000-000000000000'), kind, value);
select kasuwa_enable_tenant_rls('blocklist_entry');

-- Composer: drafts, scheduled sends and sent mail.
create table outbound_email (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  account_id uuid not null references connected_account(id) on delete cascade,
  member_id uuid references tenant_member(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'sent', 'failed')),
  payload jsonb not null,
  scheduled_at timestamptz,
  track_opens boolean not null default false,
  track_clicks boolean not null default false,
  message_id uuid references message(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('outbound_email');

-- Records an email is linked to (timeline "email linked").
create table message_record_link (
  tenant_id uuid not null references tenant(id) on delete cascade,
  message_id uuid not null references message(id) on delete cascade,
  object text not null,
  record_id uuid not null,
  primary key (message_id, object, record_id)
);
create index mrl_record_idx on message_record_link (tenant_id, object, record_id);
select kasuwa_enable_tenant_rls('message_record_link');

create table email_template (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  owner_member_id uuid references tenant_member(id) on delete cascade,
  name text not null,
  subject text not null default '',
  body_html text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('email_template');

create table email_snippet (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  owner_member_id uuid references tenant_member(id) on delete cascade,
  shortcut text not null,
  body_html text not null,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('email_snippet');

-- Short links for click tracking (1:1 mail and campaigns). The public redirect has no tenant context;
-- it reads this table through the owner pool (not FORCE RLS), so it stays tenant-isolated for the app role.
create table short_link (
  code text primary key,
  tenant_id uuid not null references tenant(id) on delete cascade,
  target_url text not null,
  message_id uuid references message(id) on delete cascade,
  delivery_id uuid,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('short_link', false, 'programme_id', false);

create table email_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('open', 'click', 'bounce', 'complaint', 'unsubscribe', 'delivered')),
  message_id uuid references message(id) on delete cascade,
  delivery_id uuid,
  link_code text,
  is_bot boolean not null default false,
  user_agent text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index email_event_msg_idx on email_event (tenant_id, message_id);
create index email_event_delivery_idx on email_event (tenant_id, delivery_id);
select kasuwa_enable_tenant_rls('email_event', false, 'programme_id', false);

create table sending_domain (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  domain text not null,
  driver text not null default 'log' check (driver in ('log', 'ses', 'resend')),
  status text not null default 'pending' check (status in ('pending', 'verified', 'failed')),
  dkim_selector text not null,
  dkim_private_key_enc text,
  records jsonb not null default '[]',
  last_checked_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, domain)
);
select kasuwa_enable_tenant_rls('sending_domain');

-- Shared inbox routing: inbound address -> channel. Global lookup (no FORCE RLS) because the SMTP
-- listener and provider webhooks have no tenant context until the recipient is resolved.
create table inbound_route (
  address text primary key,
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel_id uuid not null references message_channel(id) on delete cascade
);
select kasuwa_enable_tenant_rls('inbound_route', false, 'programme_id', false);

-- Push notification routing (Gmail watch by mailbox address, Graph subscription by id). Global lookup:
-- webhook calls carry no tenant until the key is resolved.
create table push_route (
  kind text not null check (kind in ('gmail', 'graph')),
  key text not null,
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel_id uuid not null references message_channel(id) on delete cascade,
  primary key (kind, key)
);
select kasuwa_enable_tenant_rls('push_route', false, 'programme_id', false);
