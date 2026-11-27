-- S1: permission sets, row-level rules, record sharing, related-record access paths, RLS context helpers.
-- The per-tenant/per-object RLS functions and policies are generated at runtime by the RLS compiler
-- (apps/api/src/modules/permissions/rls); this file holds the static pieces they call.

alter table object_metadata add column is_private boolean not null default false;

-- Additive bundles assigned on top of a role.
create table permission_set (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  label text not null,
  description text,
  flags text[] not null default '{}',
  can_read_all boolean not null default false,
  can_create_all boolean not null default false,
  can_update_all boolean not null default false,
  can_soft_delete_all boolean not null default false,
  can_destroy_all boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, label)
);
select kasuwa_enable_tenant_rls('permission_set');

create table permission_set_object (
  tenant_id uuid not null references tenant(id) on delete cascade,
  permission_set_id uuid not null references permission_set(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  can_read boolean,
  can_create boolean,
  can_update boolean,
  can_soft_delete boolean,
  can_destroy boolean,
  primary key (permission_set_id, object_id)
);
select kasuwa_enable_tenant_rls('permission_set_object');

create table permission_set_assignment (
  tenant_id uuid not null references tenant(id) on delete cascade,
  permission_set_id uuid not null references permission_set(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (permission_set_id, member_id)
);
select kasuwa_enable_tenant_rls('permission_set_assignment');

-- predicate: { and: [...] } | { or: [...] } | { not: node } | { field, op, value | ref }
create table row_level_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  role_id uuid not null references role(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  predicate jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (role_id, object_id)
);
select kasuwa_enable_tenant_rls('row_level_rule');

create table record_share (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  record_id uuid not null,
  grantee_type text not null check (grantee_type in ('member', 'team', 'role')),
  grantee_id uuid not null,
  access text not null check (access in ('none', 'read', 'edit', 'full')),
  reason text not null default 'manual' check (reason in ('owner', 'manual', 'rule')),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (object_id, record_id, grantee_type, grantee_id)
);
create index record_share_lookup_idx on record_share (tenant_id, object_id, record_id);
create index record_share_grantee_idx on record_share (tenant_id, grantee_type, grantee_id);
select kasuwa_enable_tenant_rls('record_share');

-- chain: [{ fromField: 'company_id', toObject: 'company' }, ...] up to 3 hops.
-- "object" rows become visible when the record at the end of the chain is visible.
create table access_path (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  label text not null default '',
  chain jsonb not null check (jsonb_typeof(chain) = 'array' and jsonb_array_length(chain) between 1 and 3),
  created_at timestamptz not null default now()
);
create index access_path_object_idx on access_path (tenant_id, object_id);
select kasuwa_enable_tenant_rls('access_path');

-- Bookkeeping for generated policies so they can be dropped when the config goes away.
create table rls_compiled (
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  table_name text not null,
  function_name text not null,
  policy_names text[] not null,
  compiled_at timestamptz not null default now(),
  primary key (tenant_id, object_id)
);
-- Owner-only bookkeeping: the compiler runs as the migration owner.
select kasuwa_enable_tenant_rls('rls_compiled');
revoke all on rls_compiled from kasuwa_app;

-- ---------------------------------------------------------------------------
-- Context helpers read by generated policies. They derive everything from app.tenant_id / app.user_id
-- so a caller cannot spoof role membership by setting an extra GUC.
-- ---------------------------------------------------------------------------
-- app.member_id / app.role_ids are optional caches set by the request layer; absent, they are derived.
create function kasuwa_ctx_member_id() returns uuid language sql stable as
$$ select coalesce(
     nullif(current_setting('app.member_id', true), '')::uuid,
     (select m.id from tenant_member m
       where m.tenant_id = kasuwa_current_tenant() and m.user_id = kasuwa_current_user() and m.status = 'active' limit 1)) $$;

create function kasuwa_ctx_role_ids() returns uuid[] language sql stable as
$$ select case when nullif(current_setting('app.role_ids', true), '') is not null
     then string_to_array(trim(both '{}' from current_setting('app.role_ids', true)), ',')::uuid[]
     else (select coalesce(array_agg(distinct ra.role_id), '{}'::uuid[]) from role_assignment ra
       where ra.tenant_id = kasuwa_current_tenant() and ra.target_type = 'member' and ra.target_id = kasuwa_ctx_member_id())
   end $$;

create function kasuwa_ctx_team_ids() returns uuid[] language sql stable as
$$ select coalesce(array_agg(tm.team_id), '{}'::uuid[]) from team_member tm
   where tm.tenant_id = kasuwa_current_tenant() and tm.user_id = kasuwa_current_user() $$;

create function kasuwa_ctx_programme_ids() returns uuid[] language sql stable as
$$ select coalesce(array_agg(pm.programme_id), '{}'::uuid[]) from programme_member pm
   where pm.tenant_id = kasuwa_current_tenant() and pm.user_id = kasuwa_current_user() $$;

-- currentMember.<attr> for custom attributes such as region.
create function kasuwa_ctx_member_attr(attr text) returns text language sql stable as
$$ select m.attributes ->> attr from tenant_member m where m.id = kasuwa_ctx_member_id() $$;

-- Roles strictly below any of the given roles in the hierarchy (parent_role_id chain).
create function kasuwa_role_descendants(roots uuid[]) returns uuid[] language sql stable as
$$
  with recursive d as (
    select r.id from role r where r.parent_role_id = any (roots) and r.tenant_id = kasuwa_current_tenant()
    union
    select r.id from role r join d on r.parent_role_id = d.id where r.tenant_id = kasuwa_current_tenant()
  )
  select coalesce(array_agg(id), '{}'::uuid[]) from d
$$;

-- True when `member` holds a role below one of the caller's roles.
create function kasuwa_member_is_subordinate(member uuid) returns boolean language sql stable as
$$
  select member is not null and exists (
    select 1 from role_assignment ra
    where ra.tenant_id = kasuwa_current_tenant() and ra.target_type = 'member' and ra.target_id = member
      and ra.role_id = any (kasuwa_role_descendants(kasuwa_ctx_role_ids()))
  )
$$;

-- Highest share rank (read 1, edit 2, full 3) granted to the caller on one record.
create function kasuwa_share_rank(obj uuid, rec uuid) returns integer language sql stable as
$$
  select coalesce(max(case s.access when 'full' then 3 when 'edit' then 2 when 'read' then 1 else 0 end), 0)
  from record_share s
  where s.tenant_id = kasuwa_current_tenant() and s.object_id = obj and s.record_id = rec
    and ((s.grantee_type = 'member' and s.grantee_id = kasuwa_ctx_member_id())
      or (s.grantee_type = 'team' and s.grantee_id = any (kasuwa_ctx_team_ids()))
      or (s.grantee_type = 'role' and s.grantee_id = any (kasuwa_ctx_role_ids())))
$$;
