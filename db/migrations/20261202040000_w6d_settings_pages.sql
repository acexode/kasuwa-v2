-- W6-D: per-tenant AI tool switches and tenant-managed custom indexes.
create table ai_tool_setting (
  tenant_id uuid not null references tenant(id) on delete cascade,
  tool_name text not null,
  enabled boolean not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, tool_name)
);
select kasuwa_enable_tenant_rls('ai_tool_setting');

-- Registry of indexes a workspace admin created. The physical index is partial on tenant_id, because
-- standard tables are shared by every tenant.
create table object_index (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  index_name text not null unique,
  field_ids uuid[] not null,
  is_unique boolean not null default false,
  status text not null default 'building' check (status in ('building', 'ready', 'failed')),
  error text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index object_index_object_idx on object_index (tenant_id, object_id);
select kasuwa_enable_tenant_rls('object_index');
