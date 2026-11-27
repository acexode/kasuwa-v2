-- W4-9: compliance and data protection. Standard-object tables carry the base columns (see s0_standard_objects).

-- Consent ledger (append-only by convention: a withdrawal is a new row).
create table consent_record (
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
  purpose text not null default 'marketing',
  channel text not null default 'ALL',
  lawful_basis text not null default 'CONSENT',
  status text not null default 'GRANTED',
  source text,
  ip_address text,
  text_version text,
  evidence jsonb,
  granted_at timestamptz,
  expires_at timestamptz,
  withdrawn_at timestamptz
);
create index consent_record_person_idx on consent_record (tenant_id, person_id, purpose, channel, created_at desc);
select kasuwa_enable_tenant_rls('consent_record');

-- Tenant DND list and NCC registry entries (E.164).
create table dnd_entry (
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
  e164 text not null,
  source text not null default 'TENANT',
  reason text,
  expires_at timestamptz
);
create unique index dnd_entry_number_idx on dnd_entry (tenant_id, e164) where deleted_at is null;
select kasuwa_enable_tenant_rls('dnd_entry');

create table dsar_request (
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
  person_id uuid references person(id) on delete set null,
  type text not null default 'ACCESS',
  regime text not null default 'NDPA',
  status text not null default 'RECEIVED',
  identity_status text not null default 'PENDING',
  requester_name text,
  requester_email text,
  received_at timestamptz not null default now(),
  due_at timestamptz,
  completed_at timestamptz,
  notes text,
  result jsonb,
  certificate_id uuid
);
create index dsar_request_status_idx on dsar_request (tenant_id, status, due_at);
select kasuwa_enable_tenant_rls('dsar_request');

create table retention_policy (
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
  object_api_name text not null default '',
  scope_programme_id uuid,
  age_field text not null default 'createdAt',
  age_days integer not null default 365,
  criteria jsonb,
  action text not null default 'DELETE',
  anonymise_fields jsonb,
  is_active boolean not null default true,
  last_run_at timestamptz,
  last_run_summary jsonb
);
select kasuwa_enable_tenant_rls('retention_policy');

create table legal_hold (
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
  scope_type text not null default 'RECORD',
  target_object text,
  target_id uuid,
  scope_programme_id uuid,
  reason text,
  status text not null default 'ACTIVE',
  placed_at timestamptz not null default now(),
  released_at timestamptz,
  release_reason text
);
create index legal_hold_active_idx on legal_hold (tenant_id, status, scope_type);
select kasuwa_enable_tenant_rls('legal_hold');

create table legal_hold_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  hold_id uuid not null,
  action text not null,
  actor jsonb not null default '{}',
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index legal_hold_event_hold_idx on legal_hold_event (tenant_id, hold_id, created_at);
select kasuwa_enable_tenant_rls('legal_hold_event');

-- Per-contact communication preferences.
create table communication_preference (
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  channel text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, person_id, channel)
);
select kasuwa_enable_tenant_rls('communication_preference');

create table compliance_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  opt_in_mode boolean not null default true,
  default_country text not null default 'NG',
  default_timezone text not null default 'Africa/Lagos',
  quiet_hours jsonb not null default '{}',
  regime text not null default 'NDPA',
  dsar_days jsonb not null default '{}',
  last_retention_run date,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('compliance_settings');

-- Signed certificates for retention purges and DSAR erasures.
create table purge_certificate (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null,
  subject text not null,
  body jsonb not null,
  hash text not null,
  signature text not null,
  created_at timestamptz not null default now()
);
create index purge_certificate_idx on purge_certificate (tenant_id, created_at desc);
select kasuwa_enable_tenant_rls('purge_certificate');

-- Records already anonymised by a retention policy (so nightly runs do not redo them).
create table retention_log (
  tenant_id uuid not null references tenant(id) on delete cascade,
  policy_id uuid not null,
  object text not null,
  record_id uuid not null,
  action text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, policy_id, record_id)
);
select kasuwa_enable_tenant_rls('retention_log');

-- Field-level encryption: per-tenant data key (wrapped by the master key) and blind index for equality filters.
create table tenant_data_key (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  wrapped_key text not null,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('tenant_data_key');

create table encrypted_field_index (
  tenant_id uuid not null references tenant(id) on delete cascade,
  object text not null,
  field text not null,
  record_id uuid not null,
  hmac text not null
);
create index encrypted_field_index_lookup on encrypted_field_index (tenant_id, object, field, hmac);
create index encrypted_field_index_record on encrypted_field_index (tenant_id, record_id);
select kasuwa_enable_tenant_rls('encrypted_field_index');

-- Registers.
create table transfer_register_entry (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  destination_country text not null,
  recipient text not null,
  data_categories text[] not null default '{}',
  purpose text not null default '',
  mechanism text not null default 'CONTRACT_CLAUSES',
  safeguards text,
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('transfer_register_entry');

create table sub_processor (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  purpose text not null default '',
  country text not null default '',
  data_categories text[] not null default '{}',
  dpa_signed boolean not null default false,
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('sub_processor');

create table dpia (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  title text not null,
  template text not null default 'GENERAL',
  status text not null default 'DRAFT',
  answers jsonb not null default '{}',
  risk_level text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('dpia');

create table dpa_document (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  template text not null,
  template_version text not null,
  counterparty text not null,
  body text not null,
  body_hash text not null,
  status text not null default 'PENDING',
  accepted_by uuid,
  accepted_name text,
  accepted_at timestamptz,
  accepted_ip text,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('dpa_document');
