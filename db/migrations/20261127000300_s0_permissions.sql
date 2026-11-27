-- S0 permissions core (docs/ARCHITECTURE.md section 9). S1 extends these tables.

create table role (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  universal_id uuid not null,
  label text not null,
  description text,
  is_editable boolean not null default true,
  -- Role default applied to every object unless an object_permission row overrides it.
  can_read_all boolean not null default false,
  can_create_all boolean not null default false,
  can_update_all boolean not null default false,
  can_soft_delete_all boolean not null default false,
  can_destroy_all boolean not null default false,
  can_update_settings boolean not null default false,
  -- Kasuwa addition: '*' programme visibility (tenant admins).
  access_all_programmes boolean not null default false,
  -- Roles assigned automatically to new members.
  is_default boolean not null default false,
  parent_role_id uuid references role(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, universal_id)
);
select kasuwa_enable_tenant_rls('role');

-- target_type: member | api_key | agent | app | webhook. Every actor holds a role.
create table role_assignment (
  tenant_id uuid not null references tenant(id) on delete cascade,
  role_id uuid not null references role(id) on delete cascade,
  target_type text not null,
  target_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (role_id, target_type, target_id)
);
create index role_assignment_target_idx on role_assignment (tenant_id, target_type, target_id);
select kasuwa_enable_tenant_rls('role_assignment');

-- NULL = inherit the role default; true/false overrides it for this object.
create table object_permission (
  tenant_id uuid not null references tenant(id) on delete cascade,
  role_id uuid not null references role(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  can_read boolean,
  can_create boolean,
  can_update boolean,
  can_soft_delete boolean,
  can_destroy boolean,
  primary key (role_id, object_id)
);
select kasuwa_enable_tenant_rls('object_permission');

-- Absence of a row = no restriction. false revokes.
create table field_permission (
  tenant_id uuid not null references tenant(id) on delete cascade,
  role_id uuid not null references role(id) on delete cascade,
  field_id uuid not null references field_metadata(id) on delete cascade,
  can_read boolean,
  can_update boolean,
  primary key (role_id, field_id)
);
select kasuwa_enable_tenant_rls('field_permission');

create table role_permission_flag (
  tenant_id uuid not null references tenant(id) on delete cascade,
  role_id uuid not null references role(id) on delete cascade,
  flag text not null,
  primary key (role_id, flag)
);
select kasuwa_enable_tenant_rls('role_permission_flag');
