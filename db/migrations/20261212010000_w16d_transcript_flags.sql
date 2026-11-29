-- W16-D: automatic compliance flags from transcripts. Flags now carry where they came from and the evidence (the expected line and the
-- closest line heard), and each call records that it was checked so the job and the 30-day backfill do not repeat work.

alter table qa_call_flag add column evidence jsonb;
alter table qa_call_flag add column source text not null default 'manual' check (source in ('manual', 'sampling', 'transcript'));
update qa_call_flag set source = 'sampling' where kind in ('random_sample', 'sampled');

create table qa_transcript_check (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  call_id uuid not null references call_record(id) on delete cascade,
  script_version_id uuid references call_script_version(id) on delete set null,
  outcome text not null check (outcome in ('checked', 'no_script', 'no_steps')),
  flags integer not null default 0,
  ai_used boolean not null default false,
  checked_at timestamptz not null default now(),
  unique (call_id)
);
create index qa_transcript_check_tenant_idx on qa_transcript_check (tenant_id, checked_at);
select kasuwa_enable_tenant_rls('qa_transcript_check'::regclass, true);
