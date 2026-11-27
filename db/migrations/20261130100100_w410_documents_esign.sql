-- W4-10: document templates, file library, e-signature envelopes.
-- document_template and esign_envelope are standard objects (base columns + custom jsonb) so the generic records
-- engine serves them. Signers, fields and audit events are plain tables reached through the envelope.

create table document_template (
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
  description text,
  target_object text,
  body jsonb not null default '{"blocks":[]}',
  is_active boolean not null default true
);
select kasuwa_enable_tenant_rls('document_template', true);

create table esign_envelope (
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
  status text not null default 'DRAFT',
  subject text,
  message text,
  target_object text,
  target_id uuid,
  source_file_id uuid,
  signed_file_id uuid,
  certificate_file_id uuid,
  document_hash text,
  signed_hash text,
  signing_order boolean not null default true,
  require_otp boolean not null default false,
  is_proposal boolean not null default false,
  sent_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz
);
create index esign_envelope_target_idx on esign_envelope (tenant_id, target_object, target_id);
select kasuwa_enable_tenant_rls('esign_envelope', true);

create table esign_signer (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  envelope_id uuid not null references esign_envelope(id) on delete cascade,
  name text not null,
  email text not null,
  role text not null default 'signer',
  order_index integer not null default 0,
  status text not null default 'PENDING' check (status in ('PENDING','SENT','VIEWED','SIGNED','DECLINED')),
  token_hash text not null unique,
  otp_hash text,
  otp_expires_at timestamptz,
  otp_attempts integer not null default 0,
  otp_verified_at timestamptz,
  first_viewed_at timestamptz,
  last_viewed_at timestamptz,
  view_seconds integer not null default 0,
  view_count integer not null default 0,
  signed_at timestamptz,
  signed_ip text,
  signed_user_agent text,
  declined_at timestamptz,
  decline_reason text,
  created_at timestamptz not null default now()
);
create index esign_signer_envelope_idx on esign_signer (envelope_id, order_index);
select kasuwa_enable_tenant_rls('esign_signer', true);

create table esign_field (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  envelope_id uuid not null references esign_envelope(id) on delete cascade,
  signer_id uuid not null references esign_signer(id) on delete cascade,
  type text not null check (type in ('SIGNATURE','INITIALS','DATE','TEXT')),
  page integer not null default 0,
  x double precision not null,
  y double precision not null,
  w double precision not null,
  h double precision not null,
  required boolean not null default true,
  label text,
  value jsonb,
  filled_at timestamptz
);
create index esign_field_envelope_idx on esign_field (envelope_id);
select kasuwa_enable_tenant_rls('esign_field', true);

-- Append-only audit trail; each row hashes the previous one so tampering is detectable in the certificate.
create table esign_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  envelope_id uuid not null references esign_envelope(id) on delete cascade,
  signer_id uuid references esign_signer(id) on delete set null,
  type text not null,
  ip text,
  user_agent text,
  detail jsonb not null default '{}',
  prev_hash text,
  hash text not null,
  created_at timestamptz not null default now()
);
create index esign_event_envelope_idx on esign_event (envelope_id, created_at);
select kasuwa_enable_tenant_rls('esign_event', true);

-- File library: folders, items (uploads or generated documents) and record links.
create table library_folder (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  parent_id uuid references library_folder(id) on delete cascade,
  name text not null,
  created_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index library_folder_name_idx on library_folder (tenant_id, coalesce(programme_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
select kasuwa_enable_tenant_rls('library_folder', true);

create table library_item (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  folder_id uuid references library_folder(id) on delete set null,
  file_id uuid not null,
  name text not null,
  kind text not null default 'UPLOAD' check (kind in ('UPLOAD','GENERATED','SIGNED')),
  mime_type text not null default 'application/pdf',
  size bigint not null default 0,
  template_id uuid references document_template(id) on delete set null,
  sha256 text,
  created_by uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index library_item_folder_idx on library_item (tenant_id, folder_id, created_at desc);
select kasuwa_enable_tenant_rls('library_item', true);

create table library_item_link (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  item_id uuid not null references library_item(id) on delete cascade,
  target_object text not null,
  target_id uuid not null,
  created_at timestamptz not null default now(),
  unique (item_id, target_object, target_id)
);
create index library_item_link_target_idx on library_item_link (tenant_id, target_object, target_id);
select kasuwa_enable_tenant_rls('library_item_link', true);
