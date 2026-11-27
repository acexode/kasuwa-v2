-- S0 standard objects. Every table shares the same base columns so the generic records engine can treat them uniformly:
-- id, tenant_id, programme_id, position, created_by, updated_by, created_at, updated_at, deleted_at, custom (jsonb custom fields).
-- Composite field values (name, emails, amount, ...) are jsonb columns. Relations are uuid columns named <field>_id.

create table company (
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
  domain_name jsonb,
  employees integer,
  address jsonb,
  annual_recurring_revenue jsonb,
  linkedin_link jsonb,
  ideal_customer_profile boolean not null default false,
  owner_id uuid references tenant_member(id) on delete set null
);

create table person (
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
  name jsonb not null default '{"firstName":"","lastName":""}',
  emails jsonb,
  phones jsonb,
  job_title text,
  city text,
  linkedin_link jsonb,
  company_id uuid references company(id) on delete set null,
  owner_id uuid references tenant_member(id) on delete set null
);

create table opportunity (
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
  amount jsonb,
  close_date date,
  stage text not null default 'QUALIFICATION',
  company_id uuid references company(id) on delete set null,
  point_of_contact_id uuid references person(id) on delete set null,
  owner_id uuid references tenant_member(id) on delete set null
);

create table note (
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
  body jsonb
);

create table note_target (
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
  note_id uuid not null references note(id) on delete cascade,
  target_object text not null,
  target_id uuid not null
);

create table task (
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
  body jsonb,
  due_at timestamptz,
  status text not null default 'TODO',
  assignee_id uuid references tenant_member(id) on delete set null
);

create table task_target (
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
  task_id uuid not null references task(id) on delete cascade,
  target_object text not null,
  target_id uuid not null
);

create table attachment (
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
  full_path text,
  file_category text,
  file_type text,
  file_size bigint,
  target_object text,
  target_id uuid
);

create table timeline_activity (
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
  name text not null,
  properties jsonb,
  happened_at timestamptz not null default now(),
  target_object text,
  target_id uuid,
  linked_object text,
  linked_id uuid,
  linked_cached_name text
);

-- Indexes: tenant-first, matching the default list order (created_at desc, id desc).
do $$
declare t text;
begin
  foreach t in array array['company','person','opportunity','note','note_target','task','task_target','attachment','timeline_activity'] loop
    execute format('create index %I on %I (tenant_id, created_at desc, id desc) where deleted_at is null', t || '_list_idx', t);
    execute format('create index %I on %I (tenant_id, deleted_at) where deleted_at is not null', t || '_trash_idx', t);
    execute format('create index %I on %I (tenant_id, programme_id)', t || '_prog_idx', t);
    perform kasuwa_enable_tenant_rls(t::regclass, true);
  end loop;
end $$;

create index person_company_idx on person (company_id);
create index opportunity_company_idx on opportunity (company_id);
create index opportunity_stage_idx on opportunity (tenant_id, stage);
create index note_target_target_idx on note_target (tenant_id, target_object, target_id);
create index note_target_note_idx on note_target (note_id);
create index task_target_target_idx on task_target (tenant_id, target_object, target_id);
create index task_target_task_idx on task_target (task_id);
create index attachment_target_idx on attachment (tenant_id, target_object, target_id);
create index timeline_target_idx on timeline_activity (tenant_id, target_object, target_id, happened_at desc);
