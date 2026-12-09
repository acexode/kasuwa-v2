-- W23-E: search index builds run in the background; one row per build so the admin page can show progress.
create table search_index_job (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  total integer not null default 0,
  processed integer not null default 0,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index search_index_job_object_idx on search_index_job (tenant_id, object, created_at desc);
select kasuwa_enable_tenant_rls('search_index_job');
