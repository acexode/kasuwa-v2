-- W7-C: consent subjects beyond contacts, and a separate record of the lawful basis for processing.
--
-- The ledger stays append-only. A row now belongs to one subject:
--   person         -> person_id (every row that existed before this migration; the default fills them)
--   lead           -> subject_id = lead.id (a lead-form tick before any contact exists)
--   contact_point  -> contact_point = normalised email or E.164 phone (an opt-out that applies to everyone using it)
-- lead rows may also carry the contact point the consent was given for. After an erasure the contact point is
-- replaced by its salted hash ('h:...') so an opt-out keeps working without keeping the address.

alter table consent_record alter column person_id drop not null;
alter table consent_record add column subject_type text not null default 'person';
alter table consent_record add column subject_id uuid;
alter table consent_record add column contact_point text;
-- Set on a row copied to a contact when its lead was converted; makes the copy idempotent.
alter table consent_record add column carried_from uuid;

alter table consent_record add constraint consent_record_subject_ck check (
  subject_type in ('person', 'lead', 'contact_point') and (
    (subject_type = 'person' and person_id is not null) or
    (subject_type = 'lead' and subject_id is not null) or
    (subject_type = 'contact_point' and contact_point is not null))
);
create index consent_record_lead_idx on consent_record (tenant_id, subject_id, purpose, channel, created_at desc) where subject_type = 'lead';
create index consent_record_point_idx on consent_record (tenant_id, contact_point, purpose, channel, created_at desc) where contact_point is not null;
create unique index consent_record_carried_uq on consent_record (tenant_id, carried_from, person_id) where carried_from is not null;

-- Lawful basis to PROCESS a subject's data (NDPA s.25, GDPR art.6). Not the same thing as permission to communicate.
create table processing_basis (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid references person(id) on delete cascade,
  lead_id uuid references lead(id) on delete cascade,
  purpose text not null default 'general',
  lawful_basis text not null,
  notice_version text,
  notice_text text,
  source text,
  evidence jsonb,
  carried_from uuid,
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint processing_basis_subject_ck check ((person_id is not null) <> (lead_id is not null)),
  constraint processing_basis_basis_ck check (lawful_basis in ('CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST'))
);
create index processing_basis_person_idx on processing_basis (tenant_id, person_id, recorded_at desc) where person_id is not null;
create index processing_basis_lead_idx on processing_basis (tenant_id, lead_id, recorded_at desc) where lead_id is not null;
create unique index processing_basis_carried_uq on processing_basis (tenant_id, carried_from, person_id) where carried_from is not null;
select kasuwa_enable_tenant_rls('processing_basis');
