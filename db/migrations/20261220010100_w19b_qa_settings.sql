-- W19-B: Settings -> QA. The long-silence threshold, the optional AI second opinion on borderline compliance matches, and a
-- supervisor's "request review" flag that puts a call in the QA queue as Not scored.

create table qa_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  long_silence_seconds integer not null default 30 check (long_silence_seconds between 5 and 600),
  ai_second_opinion boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('qa_settings');

alter table qa_call_flag drop constraint qa_call_flag_kind_check;
alter table qa_call_flag add constraint qa_call_flag_kind_check check (kind in ('notice_not_played', 'id_check_skipped', 'random_sample', 'sampled', 'review_requested'));
