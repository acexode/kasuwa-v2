-- S0 metadata engine: object/field metadata and generic custom records.

create table object_metadata (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  universal_id uuid not null,
  api_name text not null check (api_name ~ '^[a-z][a-zA-Z0-9]{0,62}$'),
  label_singular text not null,
  label_plural text not null,
  description text,
  icon text,
  is_system boolean not null default false,
  is_custom boolean not null default false,
  is_active boolean not null default true,
  programme_scoped boolean not null default true,
  storage text not null check (storage in ('table', 'generic')),
  table_name text not null,
  label_identifier_field text,
  duplicate_criteria jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, api_name),
  unique (tenant_id, universal_id)
);
select kasuwa_enable_tenant_rls('object_metadata');

create table field_metadata (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  universal_id uuid not null,
  api_name text not null check (api_name ~ '^[a-z][a-zA-Z0-9]{0,62}$'),
  label text not null,
  description text,
  icon text,
  type text not null,
  is_system boolean not null default false,
  is_custom boolean not null default false,
  is_nullable boolean not null default true,
  is_unique boolean not null default false,
  default_value jsonb,
  options jsonb,
  settings jsonb not null default '{}',
  relation jsonb,
  is_active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (object_id, api_name),
  unique (tenant_id, universal_id)
);
create index field_metadata_object_idx on field_metadata (tenant_id, object_id);
select kasuwa_enable_tenant_rls('field_metadata');

-- Rows of custom objects. `data` holds field values keyed by field api_name.
create table custom_record (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  object_id uuid not null references object_metadata(id) on delete cascade,
  data jsonb not null default '{}',
  position double precision not null default 0,
  created_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  updated_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index custom_record_object_idx on custom_record (tenant_id, object_id, created_at desc, id desc) where deleted_at is null;
create index custom_record_trash_idx on custom_record (tenant_id, deleted_at) where deleted_at is not null;
select kasuwa_enable_tenant_rls('custom_record', true);

-- Expression index for fields marked `settings.indexed`. SECURITY DEFINER because the runtime role cannot DDL.
-- p_table must be a tenant table with a `custom` or `data` jsonb column; p_key a field api_name.
create function kasuwa_ensure_field_index(p_table text, p_key text, p_object_id uuid default null)
returns text language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  jcol text;
  idx text;
begin
  if p_key !~ '^[a-z][a-zA-Z0-9]{0,62}$' then raise exception 'bad field key'; end if;
  if to_regclass(p_table) is null then raise exception 'unknown table'; end if;
  select attname into jcol from pg_attribute
    where attrelid = to_regclass(p_table) and attname in ('custom', 'data') and not attisdropped limit 1;
  if jcol is null or not exists (select 1 from pg_attribute where attrelid = to_regclass(p_table) and attname = 'tenant_id') then
    raise exception 'table not indexable';
  end if;
  idx := 'fx_' || md5(p_table || ':' || p_key || ':' || coalesce(p_object_id::text, ''));
  if p_object_id is not null then
    execute format('create index if not exists %I on %I ((%I ->> %L)) where object_id = %L', idx, p_table, jcol, p_key, p_object_id);
  else
    execute format('create index if not exists %I on %I ((%I ->> %L))', idx, p_table, jcol, p_key);
  end if;
  return idx;
end
$$;
revoke all on function kasuwa_ensure_field_index(text, text, uuid) from public;
grant execute on function kasuwa_ensure_field_index(text, text, uuid) to kasuwa_app;
