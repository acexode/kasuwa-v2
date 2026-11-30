-- S4: comments, mentions, task reminders, stored files and resumable uploads.
-- note / task / attachment themselves are S0 standard objects; here we add what they lack.

create table record_comment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  target_object text not null,
  target_id uuid not null,
  parent_id uuid references record_comment(id) on delete cascade,
  author_member_id uuid references tenant_member(id) on delete set null,
  body jsonb not null default '{}',
  body_text text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index record_comment_target_idx on record_comment (tenant_id, target_object, target_id, created_at);
select kasuwa_enable_tenant_rls('record_comment', true);

-- Rich text body of notes, beside the S0 note row (tiptap json + markdown + plain text for search).
create table note_content (
  note_id uuid primary key references note(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  body_json jsonb not null default '{}',
  body_markdown text not null default '',
  body_text text not null default '',
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('note_content');

create table task_reminder (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  task_id uuid not null references task(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  remind_at timestamptz not null,
  fired_at timestamptz,
  created_at timestamptz not null default now()
);
create index task_reminder_due_idx on task_reminder (remind_at) where fired_at is null;
select kasuwa_enable_tenant_rls('task_reminder');

create table mention (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  source_type text not null check (source_type in ('note','task','comment')),
  source_id uuid not null,
  member_id uuid not null references tenant_member(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (source_type, source_id, member_id)
);
select kasuwa_enable_tenant_rls('mention');

create table stored_file (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  storage_key text not null,
  name text not null,
  mime_type text not null,
  size bigint not null,
  attachment_id uuid references attachment(id) on delete set null,
  uploaded_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index stored_file_tenant_idx on stored_file (tenant_id, created_at desc);
select kasuwa_enable_tenant_rls('stored_file');

-- Resumable (chunked) upload sessions.
create table upload_session (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid references tenant_member(id) on delete set null,
  name text not null,
  mime_type text not null,
  total_size bigint not null,
  received bigint not null default 0,
  target_object text,
  target_id uuid,
  status text not null default 'open' check (status in ('open','complete','aborted')),
  file_id uuid references stored_file(id) on delete set null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('upload_session');
