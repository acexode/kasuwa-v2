-- W14-B: wallboard, QA review and leaderboard screens. Call quality figures, per-criterion notes and timestamped coaching notes
-- on QA reviews, call flags the review queue shows, compliance risks raised from a review, and the leaderboard scoring weights.

alter table call_record add column mos numeric(2,1) check (mos is null or mos between 1 and 5);
alter table call_record add column jitter_ms integer check (jitter_ms is null or jitter_ms >= 0);
alter table call_record add column packet_loss_pct numeric(4,1) check (packet_loss_pct is null or packet_loss_pct between 0 and 100);

alter table qa_evaluation add column notes jsonb not null default '{}';

-- Flags set by call analysis (recording notice, ID check) and by sampling. Long silences, low CSAT and supervisor requests are
-- derived from transcripts and surveys when the queue is read, so they are not stored here.
create table qa_call_flag (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  call_id uuid not null references call_record(id) on delete cascade,
  kind text not null check (kind in ('notice_not_played', 'id_check_skipped', 'random_sample', 'sampled')),
  severity text not null default 'info' check (severity in ('critical', 'warning', 'info')),
  at_ms integer check (at_ms is null or at_ms >= 0),
  created_at timestamptz not null default now(),
  unique (call_id, kind)
);
create index qa_call_flag_call_idx on qa_call_flag (tenant_id, call_id);
select kasuwa_enable_tenant_rls('qa_call_flag'::regclass, true);

create table qa_coaching_note (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  evaluation_id uuid not null references qa_evaluation(id) on delete cascade,
  at_ms integer not null default 0 check (at_ms >= 0),
  body text not null check (length(body) between 1 and 2000),
  shared boolean not null default false,
  author_id uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now()
);
create index qa_coaching_note_eval_idx on qa_coaching_note (tenant_id, evaluation_id, at_ms);
select kasuwa_enable_tenant_rls('qa_coaching_note'::regclass, true);

create table qa_compliance_risk (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  evaluation_id uuid not null references qa_evaluation(id) on delete cascade,
  call_id uuid not null references call_record(id) on delete cascade,
  note text,
  status text not null default 'OPEN' check (status in ('OPEN', 'CLOSED')),
  raised_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now()
);
create index qa_compliance_risk_eval_idx on qa_compliance_risk (tenant_id, evaluation_id);
select kasuwa_enable_tenant_rls('qa_compliance_risk'::regclass, true);

-- Leaderboard: how the overall score is weighted (percent, summing to 100) and what "calls against target" means.
create table call_centre_scoring (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  weights jsonb not null default '{"qa":40,"csat":30,"calls":20,"adherence":10}',
  calls_per_day integer not null default 20 check (calls_per_day between 1 and 1000),
  updated_at timestamptz not null default now(),
  updated_by_name text
);
select kasuwa_enable_tenant_rls('call_centre_scoring');
