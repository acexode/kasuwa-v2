-- W4-1 sales core: new standard-object tables (leads, households, tags, contact roles, pipelines, competitors, splits, teams,
-- assignment rules, conversion mappings) plus the account/contact/opportunity columns that support them.
-- Every standard table carries the base columns the generic records engine expects (see 20261127000400_s0_standard_objects.sql).

alter table company
  add column account_type text not null default 'B2B',
  add column parent_account_id uuid references company(id) on delete set null,
  add column tag_ids jsonb;
alter table person
  add column tag_ids jsonb;

create table tag (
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
  color text
);

create table household (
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
  address jsonb,
  primary_contact_id uuid,
  owner_id uuid references tenant_member(id) on delete set null
);

alter table person add column household_id uuid references household(id) on delete set null;
alter table household add constraint household_primary_contact_fk foreign key (primary_contact_id) references person(id) on delete set null;

create table lead (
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
  company_name text,
  emails jsonb,
  phones jsonb,
  source text not null default 'OTHER',
  status text not null default 'NEW',
  rating text,
  owner_id uuid references tenant_member(id) on delete set null,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_term text,
  utm_content text,
  notes text,
  is_converted boolean not null default false,
  converted_at timestamptz,
  converted_person_id uuid references person(id) on delete set null,
  converted_company_id uuid references company(id) on delete set null,
  converted_opportunity_id uuid,
  tag_ids jsonb
);

create table pipeline (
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
  object_api_name text not null default 'opportunity',
  is_default boolean not null default false,
  is_active boolean not null default true,
  blueprint_id uuid,
  description text
);

create table pipeline_stage (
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
  pipeline_id uuid not null references pipeline(id) on delete cascade,
  stage_key text not null,
  probability numeric not null default 0,
  stage_type text not null default 'OPEN',
  rot_after_days integer,
  color text,
  checklist jsonb,
  tips text
);

alter table opportunity
  add column pipeline_id uuid references pipeline(id) on delete set null,
  add column probability numeric,
  add column weighted_amount jsonb,
  add column stage_entered_at timestamptz,
  add column is_rotting boolean not null default false,
  add column rotting_since timestamptz,
  add column win_loss_reason text,
  add column source_lead_id uuid references lead(id) on delete set null,
  add column tag_ids jsonb;
alter table lead add constraint lead_converted_opportunity_fk foreign key (converted_opportunity_id) references opportunity(id) on delete set null;

create table contact_role (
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
  person_id uuid not null references person(id) on delete cascade,
  company_id uuid references company(id) on delete cascade,
  opportunity_id uuid references opportunity(id) on delete cascade,
  role text,
  influence text,
  is_primary boolean not null default false,
  reports_to_person_id uuid references person(id) on delete set null
);

create table competitor (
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
  website jsonb,
  strengths text,
  weaknesses text
);

create table opportunity_competitor (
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
  opportunity_id uuid not null references opportunity(id) on delete cascade,
  competitor_id uuid not null references competitor(id) on delete cascade,
  notes text
);

create table opportunity_split (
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
  opportunity_id uuid not null references opportunity(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  percent numeric not null,
  split_type text not null default 'REVENUE'
);

create table opportunity_team_member (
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
  opportunity_id uuid not null references opportunity(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  role text
);

create table lead_assignment_rule (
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
  is_active boolean not null default true,
  criteria jsonb,
  method text not null default 'ROUND_ROBIN',
  config jsonb,
  last_index integer not null default 0
);

create table lead_field_mapping (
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
  source_field text not null,
  target_object text not null,
  target_field text not null
);

-- Guided-selling checklist ticks, per opportunity and stage.
create table opportunity_stage_progress (
  tenant_id uuid not null references tenant(id) on delete cascade,
  opportunity_id uuid not null references opportunity(id) on delete cascade,
  stage_key text not null,
  item_id text not null,
  done_by uuid,
  done_at timestamptz not null default now(),
  primary key (opportunity_id, stage_key, item_id)
);

-- Per-tenant lead capture settings (not a standard object: it holds a secret).
create table lead_capture_config (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  missed_call_secret text not null,
  missed_call_source text not null default 'MISSED_CALL',
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['tag','household','lead','pipeline','pipeline_stage','contact_role','competitor','opportunity_competitor',
                           'opportunity_split','opportunity_team_member','lead_assignment_rule','lead_field_mapping'] loop
    execute format('create index %I on %I (tenant_id, created_at desc, id desc) where deleted_at is null', t || '_list_idx', t);
    execute format('create index %I on %I (tenant_id, deleted_at) where deleted_at is not null', t || '_trash_idx', t);
    execute format('create index %I on %I (tenant_id, programme_id)', t || '_prog_idx', t);
    perform kasuwa_enable_tenant_rls(t::regclass, true);
  end loop;
  perform kasuwa_enable_tenant_rls('lead_capture_config'::regclass);
  perform kasuwa_enable_tenant_rls('opportunity_stage_progress'::regclass);
end $$;

create index lead_status_idx on lead (tenant_id, status) where deleted_at is null;
create index lead_owner_idx on lead (tenant_id, owner_id) where deleted_at is null;
create index pipeline_stage_pipeline_idx on pipeline_stage (pipeline_id);
create index opportunity_pipeline_idx on opportunity (tenant_id, pipeline_id);
create index opportunity_rotting_idx on opportunity (tenant_id) where is_rotting;
create index contact_role_person_idx on contact_role (person_id);
create index contact_role_company_idx on contact_role (company_id);
create index contact_role_opp_idx on contact_role (opportunity_id);
create index company_parent_idx on company (parent_account_id);
create index person_household_idx on person (household_id);
create index opp_split_opp_idx on opportunity_split (opportunity_id);
create index opp_team_opp_idx on opportunity_team_member (opportunity_id);

-- Existing tenants: relabel person/company (API names unchanged). New fields reach existing tenants through
-- MetadataService.syncStandardObjects (insert-only, idempotent).
update object_metadata set label_singular = 'Contact', label_plural = 'Contacts' where api_name = 'person' and is_system and label_singular = 'Person';
update object_metadata set label_singular = 'Account', label_plural = 'Accounts' where api_name = 'company' and is_system and label_singular = 'Company';
update field_metadata set label = 'Account' where api_name = 'companyId' and label = 'Company'
  and object_id in (select id from object_metadata where api_name in ('person', 'opportunity') and is_system);
