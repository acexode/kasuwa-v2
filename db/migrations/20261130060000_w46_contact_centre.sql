-- W4-6 contact centre: calls, telephony connections, dispositions, scripts, recordings policy, QA, wallboards.
-- `call_record` backs the standard object `call` (base columns shared with every standard object).

create table call_record (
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
  direction text not null default 'OUTBOUND',
  status text not null default 'RINGING',
  from_number text,
  to_number text,
  started_at timestamptz,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  talk_seconds integer,
  wait_seconds integer,
  recording_ref text,
  disposition_code text,
  disposition_label text,
  notes text,
  campaign text,
  agent_id uuid references tenant_member(id) on delete set null,
  external_call_id text,
  provider text,
  person_id uuid references person(id) on delete set null,
  company_id uuid references company(id) on delete set null,
  opportunity_id uuid references opportunity(id) on delete set null,
  lead_id uuid,
  ticket_id uuid,
  legal_hold boolean not null default false,
  retention_until timestamptz,
  callback_at timestamptz
);
create index call_record_list_idx on call_record (tenant_id, created_at desc, id desc) where deleted_at is null;
create index call_record_trash_idx on call_record (tenant_id, deleted_at) where deleted_at is not null;
create index call_record_prog_idx on call_record (tenant_id, programme_id);
create index call_record_person_idx on call_record (tenant_id, person_id, started_at desc);
create index call_record_company_idx on call_record (tenant_id, company_id);
create index call_record_agent_idx on call_record (tenant_id, agent_id, started_at desc);
create unique index call_record_external_uq on call_record (tenant_id, provider, external_call_id) where external_call_id is not null;
select kasuwa_enable_tenant_rls('call_record'::regclass, true);

create table telephony_connection (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  provider text not null,
  name text not null,
  config jsonb not null default '{}',
  secrets_enc text,
  active boolean not null default true,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index telephony_connection_idx on telephony_connection (tenant_id, active);
select kasuwa_enable_tenant_rls('telephony_connection'::regclass, true);

create table telephony_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  connection_id uuid references telephony_connection(id) on delete set null,
  provider text not null,
  event_id text not null,
  name text not null,
  payload jsonb not null default '{}',
  received_at timestamptz not null default now(),
  unique (tenant_id, provider, event_id)
);
select kasuwa_enable_tenant_rls('telephony_event'::regclass);

create table telephony_agent (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  provider text not null,
  external_agent_id text not null,
  member_id uuid references tenant_member(id) on delete set null,
  state text not null default 'OFFLINE',
  call_external_id text,
  campaign text,
  since timestamptz not null default now(),
  unique (tenant_id, provider, external_agent_id)
);
create index telephony_agent_member_idx on telephony_agent (tenant_id, member_id);
select kasuwa_enable_tenant_rls('telephony_agent'::regclass);

create table call_transcript (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  call_id uuid not null references call_record(id) on delete cascade,
  lines jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  unique (call_id)
);
select kasuwa_enable_tenant_rls('call_transcript'::regclass);

create table recording_policy (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  retention_days integer check (retention_days is null or retention_days > 0),
  legal_hold boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index recording_policy_uq on recording_policy (tenant_id, programme_id) nulls not distinct;
select kasuwa_enable_tenant_rls('recording_policy'::regclass, true);

-- Dispositions
create table disposition_tree (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  campaign text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('disposition_tree'::regclass, true);

create table disposition (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  tree_id uuid not null references disposition_tree(id) on delete cascade,
  parent_id uuid references disposition(id) on delete cascade,
  code text not null,
  label text not null,
  position integer not null default 0,
  wrapup_seconds integer not null default 0,
  required_fields jsonb not null default '[]',
  mapping jsonb not null default '[]',
  callback boolean not null default false,
  external_code text,
  category text,
  unique (tree_id, code)
);
select kasuwa_enable_tenant_rls('disposition'::regclass);

-- Scripts
create table call_script (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  description text,
  campaign text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('call_script'::regclass, true);

create table call_script_version (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  script_id uuid not null references call_script(id) on delete cascade,
  version integer not null,
  variant text not null default 'A',
  weight integer not null default 100 check (weight >= 0),
  status text not null default 'DRAFT',
  graph jsonb not null default '{}',
  published_at timestamptz,
  published_by uuid,
  created_at timestamptz not null default now(),
  unique (script_id, version)
);
select kasuwa_enable_tenant_rls('call_script_version'::regclass);

create table script_run (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  call_id uuid references call_record(id) on delete set null,
  script_version_id uuid not null references call_script_version(id) on delete cascade,
  member_id uuid,
  current_node text,
  path jsonb not null default '[]',
  answers jsonb not null default '{}',
  acknowledged jsonb not null default '[]',
  completed boolean not null default false,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
create index script_run_call_idx on script_run (tenant_id, call_id);
select kasuwa_enable_tenant_rls('script_run'::regclass);

-- QA
create table qa_scorecard (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  sections jsonb not null default '[]',
  pass_mark numeric not null default 80,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('qa_scorecard'::regclass, true);

create table qa_calibration (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  scorecard_id uuid not null references qa_scorecard(id) on delete cascade,
  call_id uuid not null references call_record(id) on delete cascade,
  evaluator_ids uuid[] not null default '{}',
  status text not null default 'OPEN',
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('qa_calibration'::regclass, true);

create table qa_evaluation (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  call_id uuid not null references call_record(id) on delete cascade,
  scorecard_id uuid not null references qa_scorecard(id) on delete restrict,
  evaluator_id uuid references tenant_member(id) on delete set null,
  agent_id uuid references tenant_member(id) on delete set null,
  status text not null default 'DRAFT',
  answers jsonb not null default '{}',
  score numeric,
  auto_failed boolean not null default false,
  passed boolean,
  ai_generated boolean not null default false,
  ai_model text,
  feedback text,
  coaching_notes text,
  calibration_id uuid references qa_calibration(id) on delete set null,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index qa_evaluation_call_idx on qa_evaluation (tenant_id, call_id);
create index qa_evaluation_agent_idx on qa_evaluation (tenant_id, agent_id, status);
select kasuwa_enable_tenant_rls('qa_evaluation'::regclass, true);

create table qa_sampling_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  scorecard_id uuid not null references qa_scorecard(id) on delete cascade,
  criteria jsonb not null default '{}',
  percent numeric not null default 5 check (percent >= 0 and percent <= 100),
  per_agent_max integer,
  evaluator_id uuid references tenant_member(id) on delete set null,
  active boolean not null default true,
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('qa_sampling_rule'::regclass, true);

create table qa_dispute (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  evaluation_id uuid not null references qa_evaluation(id) on delete cascade,
  raised_by uuid,
  reason text not null,
  status text not null default 'OPEN',
  resolution_note text,
  adjusted_score numeric,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index qa_dispute_eval_idx on qa_dispute (tenant_id, evaluation_id);
select kasuwa_enable_tenant_rls('qa_dispute'::regclass);

-- Wallboards
create table wallboard (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  source text not null default 'computed',
  campaign text,
  widgets jsonb not null default '["waiting","asa","aht","sla","abandon","agents"]',
  sla_seconds integer not null default 20,
  refresh_seconds integer not null default 5 check (refresh_seconds >= 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('wallboard'::regclass, true);
