-- S5: workflows, runs, approvals, blueprint transitions, outbound webhooks, logic functions.
-- Grants to kasuwa_app follow the foundation's default privileges for new tables.

create table workflow (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id) on delete set null,
  name text not null,
  description text,
  -- Version run by default for new events (null until first publish).
  active_version_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
select kasuwa_enable_tenant_rls('workflow', true);

create table workflow_version (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  workflow_id uuid not null references workflow(id) on delete cascade,
  version int not null,
  status text not null check (status in ('DRAFT','ACTIVE','DEACTIVATED','ARCHIVED')),
  trigger jsonb not null,
  steps jsonb not null default '[]',
  definition_hash text not null,
  published_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workflow_id, version)
);
-- At most one draft and one active version per workflow.
create unique index workflow_version_one_draft on workflow_version (workflow_id) where status = 'DRAFT';
create unique index workflow_version_one_active on workflow_version (workflow_id) where status = 'ACTIVE';
select kasuwa_enable_tenant_rls('workflow_version');

-- Edit lock so two admins do not overwrite one draft.
create table workflow_edit_lock (
  workflow_id uuid primary key references workflow(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  user_id uuid not null,
  expires_at timestamptz not null
);
select kasuwa_enable_tenant_rls('workflow_edit_lock');

create table workflow_run (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  workflow_id uuid not null references workflow(id) on delete cascade,
  version_id uuid not null references workflow_version(id) on delete cascade,
  status text not null check (status in ('ENQUEUED','RUNNING','WAITING','COMPLETED','FAILED','STOPPED')),
  state jsonb not null default '{}',
  trigger_type text not null,
  record_id uuid,
  -- Next time a WAITING run must be woken (delay or event timeout).
  wake_at timestamptz,
  -- Event a WAITING run is waiting for (wait_for_event) and its match filter.
  wait_event text,
  wait_match jsonb,
  heartbeat_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index workflow_run_list_idx on workflow_run (tenant_id, workflow_id, created_at desc);
create index workflow_run_wake_idx on workflow_run (wake_at) where status = 'WAITING';
create index workflow_run_event_idx on workflow_run (tenant_id, wait_event) where status = 'WAITING' and wait_event is not null;
create index workflow_run_stale_idx on workflow_run (heartbeat_at) where status = 'RUNNING';
select kasuwa_enable_tenant_rls('workflow_run');

create table approval_process (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  name text not null,
  entry_criteria jsonb,
  steps jsonb not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('approval_process');

create table approval_request (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  process_id uuid not null references approval_process(id) on delete cascade,
  object text not null,
  record_id uuid not null,
  submitter_id uuid not null,
  status text not null check (status in ('PENDING','APPROVED','REJECTED','CANCELLED')),
  -- Whole ApprovalRequest document (step index, approvers, history).
  state jsonb not null,
  run_id uuid,
  run_step_id text,
  -- Transition this approval satisfies, when used for stage gating.
  transition_id uuid,
  -- Set when an approved request was spent on a stage change.
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The lock: one pending request per record.
create unique index approval_request_one_pending on approval_request (tenant_id, object, record_id) where status = 'PENDING';
create index approval_request_inbox_idx on approval_request using gin ((state -> 'approvers') jsonb_path_ops);
select kasuwa_enable_tenant_rls('approval_request');

create table transition_def (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  field text not null,
  from_option text,
  to_option text not null,
  requirements jsonb not null default '{}',
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index transition_def_unique on transition_def (tenant_id, object, field, coalesce(from_option, ''), to_option);
select kasuwa_enable_tenant_rls('transition_def');

-- Checklist ticks per record and transition.
create table transition_checklist_state (
  tenant_id uuid not null references tenant(id) on delete cascade,
  transition_id uuid not null references transition_def(id) on delete cascade,
  record_id uuid not null,
  item_id text not null,
  done_by uuid,
  done_at timestamptz not null default now(),
  primary key (transition_id, record_id, item_id)
);
select kasuwa_enable_tenant_rls('transition_checklist_state');

create table webhook (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  url text not null,
  event_patterns text[] not null,
  -- Encrypted at rest by the application (AES-256-GCM, key from config).
  secret_enc text not null,
  is_active boolean not null default true,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('webhook');

create table webhook_delivery (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  webhook_id uuid not null references webhook(id) on delete cascade,
  event_type text not null,
  payload jsonb not null,
  status text not null check (status in ('PENDING','DELIVERED','RETRYING','DEAD')),
  attempts int not null default 0,
  next_attempt_at timestamptz,
  log jsonb not null default '[]',
  replay_of uuid references webhook_delivery(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index webhook_delivery_due_idx on webhook_delivery (next_attempt_at) where status in ('PENDING','RETRYING');
create index webhook_delivery_list_idx on webhook_delivery (tenant_id, webhook_id, created_at desc);
select kasuwa_enable_tenant_rls('webhook_delivery');

create table logic_function (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  code text not null,
  timeout_ms int not null default 5000 check (timeout_ms between 100 and 30000),
  -- { http?: { path, method }, cron?: { expression }, event?: { pattern, object? } }
  triggers jsonb not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name)
);
create unique index logic_function_http_path on logic_function (tenant_id, (triggers #>> '{http,path}')) where triggers ? 'http';
select kasuwa_enable_tenant_rls('logic_function');

create table logic_function_secret (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  function_id uuid not null references logic_function(id) on delete cascade,
  name text not null,
  value_enc text not null,
  is_secret boolean not null default true,
  unique (function_id, name)
);
select kasuwa_enable_tenant_rls('logic_function_secret');

create table logic_function_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  function_id uuid not null references logic_function(id) on delete cascade,
  trigger_type text not null,
  ok boolean not null,
  duration_ms int not null,
  logs jsonb not null default '[]',
  error text,
  created_at timestamptz not null default now()
);
create index logic_function_log_idx on logic_function_log (function_id, created_at desc);
select kasuwa_enable_tenant_rls('logic_function_log');
