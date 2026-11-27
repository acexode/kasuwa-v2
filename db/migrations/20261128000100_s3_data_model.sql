-- S3: FX, validation rules, record types, translations, auto-number, search index, merge log, NG reference data.

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- FX
-- ---------------------------------------------------------------------------
create table fx_setting (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  corporate_currency text not null default 'NGN' check (corporate_currency ~ '^[A-Z]{3}$'),
  provider text not null default 'manual',
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('fx_setting');

create table fx_rate (
  tenant_id uuid not null references tenant(id) on delete cascade,
  rate_date date not null,
  base text not null check (base ~ '^[A-Z]{3}$'),
  quote text not null check (quote ~ '^[A-Z]{3}$'),
  rate numeric(24, 10) not null check (rate > 0),
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  primary key (tenant_id, base, quote, rate_date),
  check (base <> quote)
);
select kasuwa_enable_tenant_rls('fx_rate');

-- Rate for 1 unit of p_from in p_to on or before p_on: direct, inverse, then via the corporate currency.
create function kasuwa_fx_rate(p_from text, p_to text, p_on date) returns numeric
language plpgsql stable as
$$
declare
  r numeric;
  corp text;
  a numeric;
  b numeric;
begin
  if p_from = p_to then return 1; end if;
  select rate into r from fx_rate where base = p_from and quote = p_to and rate_date <= p_on
    order by rate_date desc limit 1;
  if r is not null then return r; end if;
  select 1 / rate into r from fx_rate where base = p_to and quote = p_from and rate_date <= p_on
    order by rate_date desc limit 1;
  if r is not null then return r; end if;
  select corporate_currency into corp from fx_setting limit 1;
  if corp is null or corp in (p_from, p_to) then return null; end if;
  a := kasuwa_fx_rate(p_from, corp, p_on);
  b := kasuwa_fx_rate(corp, p_to, p_on);
  if a is null or b is null then return null; end if;
  return a * b;
end
$$;

create function kasuwa_fx_convert(p_amount numeric, p_from text, p_to text, p_on date) returns numeric
language sql stable as
$$ select p_amount * kasuwa_fx_rate(p_from, p_to, p_on) $$;

-- ---------------------------------------------------------------------------
-- Validation rules: the expression must evaluate true. A write is rejected only when it yields false (null passes).
-- ---------------------------------------------------------------------------
create table validation_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  name text not null,
  description text,
  expression text not null,
  error_message text not null,
  error_field text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, object_id, name)
);
create index validation_rule_object_idx on validation_rule (tenant_id, object_id) where is_active;
select kasuwa_enable_tenant_rls('validation_rule');

-- ---------------------------------------------------------------------------
-- Record types (picklist subsets per type)
-- ---------------------------------------------------------------------------
create table record_type (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  api_name text not null check (api_name ~ '^[a-z][a-zA-Z0-9]{0,62}$'),
  label text not null,
  description text,
  is_default boolean not null default false,
  is_active boolean not null default true,
  -- { "<selectFieldApiName>": ["OPTION_VALUE", ...] }
  picklist_values jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, object_id, api_name)
);
select kasuwa_enable_tenant_rls('record_type');

-- ---------------------------------------------------------------------------
-- Metadata translations
-- ---------------------------------------------------------------------------
create table metadata_translation (
  tenant_id uuid not null references tenant(id) on delete cascade,
  entity_type text not null check (entity_type in ('object', 'field', 'option', 'view', 'layout')),
  entity_id text not null,
  locale text not null check (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  key text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, entity_type, entity_id, locale, key)
);
select kasuwa_enable_tenant_rls('metadata_translation');

-- ---------------------------------------------------------------------------
-- AUTO_NUMBER: gap-tolerant per-field sequence
-- ---------------------------------------------------------------------------
create table auto_number_counter (
  tenant_id uuid not null references tenant(id) on delete cascade,
  field_id uuid not null references field_metadata(id) on delete cascade,
  next_value bigint not null default 1,
  primary key (tenant_id, field_id)
);
select kasuwa_enable_tenant_rls('auto_number_counter');

create function kasuwa_next_auto_number(p_field uuid) returns bigint
language sql volatile as
$$
  insert into auto_number_counter (tenant_id, field_id, next_value)
  values (kasuwa_current_tenant(), p_field, 2)
  on conflict (tenant_id, field_id) do update set next_value = auto_number_counter.next_value + 1
  returning next_value - 1
$$;

-- ---------------------------------------------------------------------------
-- Search: one row per searchable record. Maintained from record events and on demand (reindex).
-- ---------------------------------------------------------------------------
create table search_config (
  tenant_id uuid not null references tenant(id) on delete cascade,
  object_id uuid not null references object_metadata(id) on delete cascade,
  fields text[] not null default '{}',
  is_enabled boolean not null default true,
  primary key (tenant_id, object_id)
);
select kasuwa_enable_tenant_rls('search_config');

create table search_doc (
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  object text not null,
  record_id uuid not null,
  title text not null default '',
  body text not null default '',
  tsv tsvector generated always as (
    setweight(to_tsvector('simple', title), 'A') || setweight(to_tsvector('simple', body), 'C')
  ) stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, object, record_id)
);
create index search_doc_tsv_idx on search_doc using gin (tsv);
create index search_doc_title_trgm_idx on search_doc using gin (lower(title) gin_trgm_ops);
select kasuwa_enable_tenant_rls('search_doc', true);

-- ---------------------------------------------------------------------------
-- Merge log (also written to the timeline by the service)
-- ---------------------------------------------------------------------------
create table merge_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  survivor_id uuid not null,
  merged_ids uuid[] not null,
  field_priority jsonb not null default '{}',
  actor jsonb not null,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('merge_log');

-- ---------------------------------------------------------------------------
-- Nigerian state / LGA reference data (global, read-only). Sample LGAs: Lagos and FCT; the rest load via seed script.
-- ---------------------------------------------------------------------------
create table ng_location (
  state text not null,
  lga text not null default '',
  primary key (state, lga)
);
insert into ng_location (state) values
  ('Abia'),('Adamawa'),('Akwa Ibom'),('Anambra'),('Bauchi'),('Bayelsa'),('Benue'),('Borno'),('Cross River'),('Delta'),
  ('Ebonyi'),('Edo'),('Ekiti'),('Enugu'),('FCT'),('Gombe'),('Imo'),('Jigawa'),('Kaduna'),('Kano'),('Katsina'),('Kebbi'),
  ('Kogi'),('Kwara'),('Lagos'),('Nasarawa'),('Niger'),('Ogun'),('Ondo'),('Osun'),('Oyo'),('Plateau'),('Rivers'),
  ('Sokoto'),('Taraba'),('Yobe'),('Zamfara');
insert into ng_location (state, lga) values
  ('Lagos','Agege'),('Lagos','Ajeromi-Ifelodun'),('Lagos','Alimosho'),('Lagos','Amuwo-Odofin'),('Lagos','Apapa'),
  ('Lagos','Badagry'),('Lagos','Epe'),('Lagos','Eti-Osa'),('Lagos','Ibeju-Lekki'),('Lagos','Ifako-Ijaiye'),
  ('Lagos','Ikeja'),('Lagos','Ikorodu'),('Lagos','Kosofe'),('Lagos','Lagos Island'),('Lagos','Lagos Mainland'),
  ('Lagos','Mushin'),('Lagos','Ojo'),('Lagos','Oshodi-Isolo'),('Lagos','Shomolu'),('Lagos','Surulere'),
  ('FCT','Abaji'),('FCT','Abuja Municipal'),('FCT','Bwari'),('FCT','Gwagwalada'),('FCT','Kuje'),('FCT','Kwali');
