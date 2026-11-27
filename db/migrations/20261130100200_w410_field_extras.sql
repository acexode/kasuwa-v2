-- W4-10: custom buttons, geolocation check-ins, config sandboxes. custom_button and check_in are standard objects.

create table custom_button (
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
  target_object text not null default '',
  placement text not null default 'RECORD',
  action_type text not null default 'URL',
  url_template text,
  workflow_id uuid,
  function_name text,
  visibility_expression text,
  icon text,
  confirm_message text,
  open_in_new_tab boolean not null default true,
  is_active boolean not null default true
);
create index custom_button_object_idx on custom_button (tenant_id, target_object) where deleted_at is null;
select kasuwa_enable_tenant_rls('custom_button', true);

create table check_in (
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
  target_object text not null default '',
  target_id uuid,
  member_id uuid references tenant_member(id) on delete set null,
  status text not null default 'OPEN',
  checked_in_at timestamptz not null default now(),
  checked_out_at timestamptz,
  location jsonb,
  check_out_location jsonb,
  distance_from_record_m integer,
  photo_file_id uuid,
  note text
);
create index check_in_target_idx on check_in (tenant_id, target_object, target_id);
create index check_in_member_idx on check_in (tenant_id, member_id, checked_in_at desc);
select kasuwa_enable_tenant_rls('check_in', true);

create table config_sandbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  status text not null default 'DRAFT' check (status in ('DRAFT','DEPLOYED')),
  manifest jsonb not null,
  masked_sample boolean not null default false,
  diff jsonb,
  created_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now(),
  deployed_at timestamptz
);
select kasuwa_enable_tenant_rls('config_sandbox');

-- The MAP view type (accounts or contacts on a map). Same constraint the views table was created with, plus MAP.
alter table view drop constraint if exists view_type_check;
alter table view add constraint view_type_check check (type in ('TABLE', 'KANBAN', 'CALENDAR', 'LIST', 'MAP'));
