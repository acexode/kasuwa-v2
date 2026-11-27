-- W4-5 omnichannel: channel accounts, templates, conversations, messages, routing, chatbots, USSD, web chat.

create table channel_account (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  kind text not null check (kind in ('WHATSAPP','SMS','WEBCHAT','MESSENGER','INSTAGRAM','TELEGRAM')),
  provider text not null,
  name text not null,
  identifier text,                       -- WhatsApp phone-number id, SMS sender id, page id, bot name
  display_phone text,
  credentials_enc text,                  -- AES-GCM JSON (access tokens, API keys, app secret)
  config jsonb not null default '{}',
  webhook_token text not null unique,    -- opaque id used in the public webhook URL
  status text not null default 'ACTIVE' check (status in ('ACTIVE','DISABLED')),
  quality_rating text,
  priority integer not null default 100, -- lower = preferred when costs tie
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index channel_account_tenant_idx on channel_account (tenant_id, kind);
-- force_rls = false: the security-definer lookup functions below run as the owner and must see the row. The app role is still filtered.
select kasuwa_enable_tenant_rls('channel_account', true, 'programme_id', false);

create table channel_template (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel_account_id uuid not null references channel_account(id) on delete cascade,
  name text not null,
  language text not null default 'en',
  category text not null default 'UTILITY' check (category in ('MARKETING','UTILITY','AUTHENTICATION','SERVICE')),
  status text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED','PAUSED','DISABLED')),
  components jsonb not null default '[]',
  external_id text,
  updated_at timestamptz not null default now(),
  unique (channel_account_id, name, language)
);
select kasuwa_enable_tenant_rls('channel_template');

create table routing_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  mode text not null default 'PUSH' check (mode in ('PUSH','PULL')),
  required_skills jsonb not null default '[]',
  channels jsonb not null default '[]',          -- empty = every channel
  overflow_queue_id uuid references routing_queue(id) on delete set null,
  overflow_after_minutes integer,
  first_response_minutes integer,
  next_response_minutes integer,
  business_calendar_id uuid,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create index routing_queue_tenant_idx on routing_queue (tenant_id);
select kasuwa_enable_tenant_rls('routing_queue', true);

create table routing_queue_member (
  tenant_id uuid not null references tenant(id) on delete cascade,
  queue_id uuid not null references routing_queue(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  primary key (queue_id, member_id)
);
select kasuwa_enable_tenant_rls('routing_queue_member');

create table agent_routing_profile (
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  presence text not null default 'OFFLINE' check (presence in ('ONLINE','AWAY','OFFLINE')),
  skills jsonb not null default '[]',
  capacity jsonb not null default '{"WHATSAPP":3,"SMS":3,"WEBCHAT":3,"MESSENGER":3,"INSTAGRAM":3,"TELEGRAM":3}',
  presence_at timestamptz not null default now(),
  primary key (tenant_id, member_id)
);
select kasuwa_enable_tenant_rls('agent_routing_profile');

create table canned_response (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  shortcut text,
  body text not null,
  owner_member_id uuid references tenant_member(id) on delete cascade, -- null = shared
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('canned_response');

-- Standard object: conversation
create table conversation (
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
  subject text not null default '',
  channel text not null default 'WEBCHAT',
  channel_account_id uuid references channel_account(id) on delete set null,
  contact_address text,
  person_id uuid references person(id) on delete set null,
  lead_id uuid,
  status text not null default 'OPEN',
  assignee_id uuid references tenant_member(id) on delete set null,
  queue_id uuid references routing_queue(id) on delete set null,
  handled_by text not null default 'UNASSIGNED',
  priority text not null default 'NORMAL',
  language text,
  snoozed_until timestamptz,
  last_message_at timestamptz,
  last_inbound_at timestamptz,
  last_message_preview text,
  unread_count integer not null default 0,
  first_response_due_at timestamptz,
  first_responded_at timestamptz,
  next_response_due_at timestamptz,
  sla_breached boolean not null default false,
  queued_at timestamptz,
  external_key text
);
create index conversation_tenant_status_idx on conversation (tenant_id, status, last_message_at desc) where deleted_at is null;
create index conversation_person_idx on conversation (tenant_id, person_id);
create index conversation_assignee_idx on conversation (tenant_id, assignee_id) where status = 'OPEN';
create unique index conversation_external_key_uq on conversation (tenant_id, channel_account_id, external_key)
  where external_key is not null and status <> 'DONE' and deleted_at is null;
select kasuwa_enable_tenant_rls('conversation', true);

-- Standard object: chatMessage
create table chat_message (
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
  conversation_id uuid not null references conversation(id) on delete cascade,
  direction text not null default 'OUT',
  sender_type text not null default 'AGENT',
  kind text not null default 'TEXT',
  body text,
  channel_account_id uuid references channel_account(id) on delete set null,
  external_id text,
  status text not null default 'QUEUED',
  error text,
  media jsonb,
  interactive jsonb,
  template_name text,
  sender_member_id uuid references tenant_member(id) on delete set null,
  mentions jsonb,
  cost jsonb,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz
);
create index chat_message_conversation_idx on chat_message (tenant_id, conversation_id, created_at);
create unique index chat_message_external_uq on chat_message (tenant_id, channel_account_id, external_id, direction) where external_id is not null;
select kasuwa_enable_tenant_rls('chat_message', true);

create table chatbot (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  channels jsonb not null default '[]',        -- channel kinds this bot answers on; empty = all
  channel_account_ids jsonb not null default '[]',
  flow jsonb not null default '{"start":null,"nodes":[]}',
  status text not null default 'DRAFT' check (status in ('DRAFT','LIVE','OFF')),
  handoff_queue_id uuid references routing_queue(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('chatbot');

create table chatbot_session (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  chatbot_id uuid not null references chatbot(id) on delete cascade,
  conversation_id uuid not null references conversation(id) on delete cascade,
  node_id text,
  vars jsonb not null default '{}',
  status text not null default 'ACTIVE' check (status in ('ACTIVE','DONE','HANDED_OFF')),
  updated_at timestamptz not null default now(),
  unique (conversation_id)
);
select kasuwa_enable_tenant_rls('chatbot_session');

create table ussd_menu (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  service_code text not null,
  webhook_token text not null unique,
  tree jsonb not null default '{"start":null,"nodes":[]}',
  status text not null default 'DRAFT' check (status in ('DRAFT','LIVE','OFF')),
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('ussd_menu', false, 'programme_id', false);

create table ussd_session (
  tenant_id uuid not null references tenant(id) on delete cascade,
  menu_id uuid not null references ussd_menu(id) on delete cascade,
  session_id text not null,
  phone text not null,
  node_id text,
  vars jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (menu_id, session_id)
);
select kasuwa_enable_tenant_rls('ussd_session');

create table webchat_session (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel_account_id uuid not null references channel_account(id) on delete cascade,
  token_hash text not null unique,
  conversation_id uuid references conversation(id) on delete set null,
  name text,
  email text,
  phone text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('webchat_session', false, 'programme_id', false);

-- Public webhooks arrive without a tenant. These resolve an opaque URL token to its owner (nothing else leaves).
create function kasuwa_channel_by_token(tok text) returns table (id uuid, tenant_id uuid)
language sql stable security definer set search_path = public, pg_temp as
$$ select c.id, c.tenant_id from channel_account c where c.webhook_token = tok and c.status = 'ACTIVE' and c.deleted_at is null $$;

create function kasuwa_ussd_by_token(tok text) returns table (id uuid, tenant_id uuid)
language sql stable security definer set search_path = public, pg_temp as
$$ select m.id, m.tenant_id from ussd_menu m where m.webhook_token = tok and m.status = 'LIVE' $$;

create function kasuwa_webchat_session_by_hash(h text) returns table (id uuid, tenant_id uuid)
language sql stable security definer set search_path = public, pg_temp as
$$ select s.id, s.tenant_id from webchat_session s where s.token_hash = h $$;
