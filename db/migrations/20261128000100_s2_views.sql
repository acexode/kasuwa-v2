-- S2: views, favourites, dashboards, reports, scheduled delivery, import/export jobs.

create table view (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  name text not null,
  type text not null default 'TABLE' check (type in ('TABLE', 'KANBAN', 'CALENDAR', 'LIST')),
  icon text,
  position double precision not null default 0,
  visibility text not null default 'SHARED' check (visibility in ('PRIVATE', 'SHARED')),
  owner_member_id uuid references tenant_member(id) on delete set null,
  shared_with jsonb not null default '{"roles":[],"teams":[],"programmes":[]}',
  filter jsonb not null default '{}',
  sorts jsonb not null default '[]',
  group_by jsonb not null default '[]',
  settings jsonb not null default '{}',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index view_object_idx on view (tenant_id, object_id, position);
select kasuwa_enable_tenant_rls('view');

create table view_field (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  view_id uuid not null references view(id) on delete cascade,
  field_id uuid not null references field_metadata(id) on delete cascade,
  position double precision not null default 0,
  width integer,
  is_visible boolean not null default true,
  aggregate_op text,
  unique (view_id, field_id)
);
select kasuwa_enable_tenant_rls('view_field');

-- Per-member favourites: a record or a view, optionally grouped in a folder.
create table favourite (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  kind text not null check (kind in ('RECORD', 'VIEW')),
  object_id uuid references object_metadata(id) on delete cascade,
  record_id uuid,
  view_id uuid references view(id) on delete cascade,
  folder text,
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  check ((kind = 'RECORD' and record_id is not null and object_id is not null) or (kind = 'VIEW' and view_id is not null))
);
create unique index favourite_record_uq on favourite (member_id, record_id) where kind = 'RECORD';
create unique index favourite_view_uq on favourite (member_id, view_id) where kind = 'VIEW';
select kasuwa_enable_tenant_rls('favourite');

create table dashboard (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  title text not null,
  layout jsonb not null default '{}',
  filters jsonb not null default '[]',
  owner_member_id uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('dashboard');

create table dashboard_widget (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  dashboard_id uuid not null references dashboard(id) on delete cascade,
  type text not null check (type in ('KPI', 'BAR', 'LINE', 'PIE', 'TABLE', 'RICH_TEXT', 'IFRAME', 'FUNNEL')),
  title text,
  grid jsonb not null default '{"x":0,"y":0,"w":4,"h":3}',
  config jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index dashboard_widget_dash_idx on dashboard_widget (dashboard_id);
select kasuwa_enable_tenant_rls('dashboard_widget');

create table report (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  type text not null check (type in ('TABULAR', 'SUMMARY', 'MATRIX')),
  object_id uuid not null references object_metadata(id) on delete cascade,
  columns jsonb not null default '[]',
  groupings jsonb not null default '{"rows":[],"columns":[]}',
  aggregates jsonb not null default '[]',
  filter jsonb not null default '{}',
  owner_member_id uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('report');

create table report_schedule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  target_type text not null check (target_type in ('REPORT', 'DASHBOARD')),
  target_id uuid not null,
  cron text not null,
  tz text not null default 'UTC',
  recipients jsonb not null default '[]',
  format text not null default 'CSV' check (format in ('CSV', 'XLSX', 'PDF')),
  is_active boolean not null default true,
  last_run_at timestamptz,
  created_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('report_schedule');

create table export_job (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid references tenant_member(id) on delete set null,
  object_id uuid not null references object_metadata(id) on delete cascade,
  format text not null check (format in ('CSV', 'XLSX')),
  spec jsonb not null default '{}',
  status text not null default 'QUEUED' check (status in ('QUEUED', 'RUNNING', 'DONE', 'FAILED')),
  processed integer not null default 0,
  total integer,
  file_path text,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
select kasuwa_enable_tenant_rls('export_job');

create table import_template (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  name text not null,
  mapping jsonb not null default '[]',
  options jsonb not null default '{}',
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('import_template');

create table import_job (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid references tenant_member(id) on delete set null,
  object_id uuid not null references object_metadata(id) on delete cascade,
  source_path text not null,
  file_name text not null,
  sheet text,
  header_row integer not null default 1,
  mapping jsonb not null default '[]',
  options jsonb not null default '{"dedup":"create"}',
  status text not null default 'UPLOADED' check (status in ('UPLOADED', 'QUEUED', 'RUNNING', 'DONE', 'FAILED')),
  total_rows integer,
  processed_rows integer not null default 0,
  created_rows integer not null default 0,
  updated_rows integer not null default 0,
  skipped_rows integer not null default 0,
  error_rows integer not null default 0,
  rejected_path text,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
select kasuwa_enable_tenant_rls('import_job');
