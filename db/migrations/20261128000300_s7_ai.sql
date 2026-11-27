-- S7: AI gateway settings, chat, agents, skills, MCP.
create table ai_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  enabled_models text[],                 -- null = every catalogue model
  allowed_providers text[],              -- null = any
  allowed_regions text[],                -- null = any
  redaction_enabled boolean not null default true,
  sensitive_fields jsonb not null default '[]',
  cache_enabled boolean not null default true,
  audit_retention_days integer not null default 90 check (audit_retention_days between 1 and 1095),
  mcp_client_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('ai_settings');

create table ai_call_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid,
  actor jsonb not null,
  provider text not null,
  model text not null,
  template text,
  template_version integer,
  prompt jsonb not null,
  response text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_tokens integer not null default 0,
  credits numeric not null default 0,
  cache_hit boolean not null default false,
  redactions integer not null default 0,
  created_at timestamptz not null default now()
);
create index ai_call_log_idx on ai_call_log (tenant_id, created_at desc);
select kasuwa_enable_tenant_rls('ai_call_log');

create table ai_cache (
  tenant_id uuid not null references tenant(id) on delete cascade,
  key text not null,
  response text not null,
  model text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, key)
);
select kasuwa_enable_tenant_rls('ai_cache');

create table ai_prompt_template (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  version integer not null,
  locale text not null default 'en',
  body text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, name, locale, version)
);
select kasuwa_enable_tenant_rls('ai_prompt_template');

create table ai_thread (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  owner_member_id uuid not null,
  title text,
  record_ref jsonb,
  agent_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_thread_owner_idx on ai_thread (tenant_id, owner_member_id, updated_at desc);
select kasuwa_enable_tenant_rls('ai_thread');

create table ai_thread_share (
  tenant_id uuid not null references tenant(id) on delete cascade,
  thread_id uuid not null references ai_thread(id) on delete cascade,
  member_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (thread_id, member_id)
);
select kasuwa_enable_tenant_rls('ai_thread_share');

create table ai_message (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  thread_id uuid not null references ai_thread(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system', 'tool')),
  parts jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index ai_message_thread_idx on ai_message (thread_id, created_at);
select kasuwa_enable_tenant_rls('ai_message');

-- A write tool call waiting for a human decision.
create table ai_approval (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  thread_id uuid references ai_thread(id) on delete cascade,
  run_id uuid,
  requested_by uuid,
  tool text not null,
  tool_call_id text,
  summary text,
  kind text not null default 'write',
  args jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'executed', 'failed')),
  edited_args jsonb,
  result jsonb,
  decided_by uuid,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index ai_approval_thread_idx on ai_approval (tenant_id, thread_id, status);
select kasuwa_enable_tenant_rls('ai_approval');

create table ai_skill (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  label text not null,
  description text not null default '',
  body text not null,
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name)
);
select kasuwa_enable_tenant_rls('ai_skill');

create table ai_agent (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  prompt text not null default '',
  model_tier text not null default 'smart',
  model text,
  tools text[] not null default '{}',
  response_schema jsonb,
  role_id uuid references role(id),
  triggers jsonb not null default '[]',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name)
);
select kasuwa_enable_tenant_rls('ai_agent');

create table ai_agent_run (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  agent_id uuid not null references ai_agent(id) on delete cascade,
  trigger jsonb not null default '{}',
  status text not null default 'running' check (status in ('running', 'completed', 'failed', 'paused', 'throttled', 'skipped')),
  input jsonb,
  output jsonb,
  error text,
  steps jsonb not null default '[]',
  pending jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index ai_agent_run_idx on ai_agent_run (tenant_id, agent_id, created_at desc);
select kasuwa_enable_tenant_rls('ai_agent_run');

create table mcp_external_server (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  url text not null,
  auth jsonb not null default '{}',
  is_active boolean not null default true,
  tools jsonb not null default '[]',
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);
select kasuwa_enable_tenant_rls('mcp_external_server');

-- Authorisation-server tables for the MCP endpoint. Global (clients register before a tenant is chosen);
-- accessed only by the MCP auth repository on the owner pool.
create table mcp_oauth_client (
  client_id text primary key,
  client_name text,
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);
create table mcp_oauth_code (
  code_hash text primary key,
  client_id text not null references mcp_oauth_client(client_id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  user_id uuid not null,
  member_id uuid,
  redirect_uri text not null,
  code_challenge text not null,
  scope text,
  expires_at timestamptz not null,
  used boolean not null default false
);
create table mcp_token (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  kind text not null check (kind in ('api_key', 'oauth_access', 'oauth_refresh')),
  tenant_id uuid not null references tenant(id) on delete cascade,
  user_id uuid not null,
  member_id uuid,
  client_id text,
  label text,
  expires_at timestamptz,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);
create index mcp_token_tenant_idx on mcp_token (tenant_id);

-- Not FORCE: the MCP auth repository resolves bearer tokens on the owner pool before a tenant is known.
select kasuwa_enable_tenant_rls('mcp_oauth_code', false, 'programme_id', false);
select kasuwa_enable_tenant_rls('mcp_token', false, 'programme_id', false);
