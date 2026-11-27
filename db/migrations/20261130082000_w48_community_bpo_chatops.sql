-- W4-8: community forums, BPO script decisions, chat integrations.
create table community_category (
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
  slug text,
  description text,
  portal_id uuid references portal(id) on delete cascade,
  visibility text not null default 'members',
  requires_moderation boolean not null default false
);
create table community_topic (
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
  title text not null default '',
  body text,
  category_id uuid not null references community_category(id) on delete cascade,
  portal_id uuid references portal(id) on delete cascade,
  status text not null default 'OPEN',
  author_portal_user_id uuid,
  author_member_id uuid,
  author_name text,
  is_pinned boolean not null default false,
  best_reply_id uuid,
  reply_count integer not null default 0,
  upvotes integer not null default 0,
  flag_count integer not null default 0,
  ticket_id uuid,
  last_activity_at timestamptz not null default now()
);
create table community_reply (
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
  body text not null default '',
  topic_id uuid not null references community_topic(id) on delete cascade,
  status text not null default 'PUBLISHED',
  author_portal_user_id uuid,
  author_member_id uuid,
  author_name text,
  upvotes integer not null default 0,
  flag_count integer not null default 0,
  is_best boolean not null default false
);
do $$
declare t text;
begin
  foreach t in array array['community_category', 'community_topic', 'community_reply'] loop
    execute format('create index %I on %I (tenant_id, created_at desc, id desc) where deleted_at is null', t || '_list_idx', t);
    execute format('create index %I on %I (tenant_id, deleted_at) where deleted_at is not null', t || '_trash_idx', t);
    execute format('create index %I on %I (tenant_id, programme_id)', t || '_prog_idx', t);
    perform kasuwa_enable_tenant_rls(t::regclass, true);
  end loop;
end $$;
create index community_topic_cat_idx on community_topic (tenant_id, category_id, status, last_activity_at desc);
create index community_reply_topic_idx on community_reply (topic_id, status);

-- One vote or flag per actor and target. actor_key is 'p:<portal user id>' or 'm:<member id>'.
create table community_vote (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  target_type text not null check (target_type in ('topic', 'reply')),
  target_id uuid not null,
  actor_key text not null,
  created_at timestamptz not null default now(),
  unique (target_type, target_id, actor_key)
);
select kasuwa_enable_tenant_rls('community_vote'::regclass);

create table community_flag (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  target_type text not null check (target_type in ('topic', 'reply')),
  target_id uuid not null,
  actor_key text not null,
  reason text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (target_type, target_id, actor_key)
);
select kasuwa_enable_tenant_rls('community_flag'::regclass);

-- BPO client script approvals (the scripts themselves belong to the dialler stream, reached through a port).
create table bpo_script_decision (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid not null references programme(id),
  script_id text not null,
  version text,
  decision text not null check (decision in ('approved', 'rejected')),
  comment text,
  decided_by uuid not null,
  created_at timestamptz not null default now()
);
create index bpo_script_decision_idx on bpo_script_decision (tenant_id, programme_id, script_id);
select kasuwa_enable_tenant_rls('bpo_script_decision'::regclass, true);

-- Chat integrations.
create table chatops_install (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  provider text not null check (provider in ('slack', 'teams', 'log')),
  external_team_id text not null,
  team_name text,
  -- JSON, encrypted with EncryptionService: botToken, webhookUrl, signingSecret
  secrets_enc text,
  default_channel text,
  scopes text,
  status text not null default 'active' check (status in ('active', 'revoked')),
  installed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, provider, external_team_id)
);
select kasuwa_enable_tenant_rls('chatops_install'::regclass);

-- Resolves an inbound Slack/Teams request to a tenant slug before any tenant is known (no tenant_id on purpose).
create table chatops_team_route (
  provider text not null,
  external_team_id text not null,
  tenant_slug text not null,
  created_at timestamptz not null default now(),
  primary key (provider, external_team_id)
);

create table chatops_route (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  install_id uuid not null references chatops_install(id) on delete cascade,
  event_type text not null,
  channel text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  unique (install_id, event_type, channel)
);
select kasuwa_enable_tenant_rls('chatops_route'::regclass);

create table chatops_user_link (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  install_id uuid not null references chatops_install(id) on delete cascade,
  external_user_id text not null,
  member_id uuid not null references tenant_member(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (install_id, external_user_id)
);
select kasuwa_enable_tenant_rls('chatops_user_link'::regclass);

create table chatops_link_code (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  install_id uuid not null references chatops_install(id) on delete cascade,
  external_user_id text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
create index chatops_link_code_hash_idx on chatops_link_code (code_hash);
select kasuwa_enable_tenant_rls('chatops_link_code'::regclass);

create table chatops_message (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  install_id uuid references chatops_install(id) on delete set null,
  event_type text not null,
  channel text,
  external_ref text,
  subject_object text,
  subject_id uuid,
  payload jsonb not null default '{}',
  status text not null default 'sent',
  error text,
  event_id text,
  created_at timestamptz not null default now()
);
create index chatops_message_subject_idx on chatops_message (tenant_id, subject_object, subject_id);
create unique index chatops_message_event_uq on chatops_message (tenant_id, event_id, install_id, channel) where event_id is not null;
select kasuwa_enable_tenant_rls('chatops_message'::regclass);
