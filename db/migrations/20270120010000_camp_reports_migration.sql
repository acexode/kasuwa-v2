-- Zoho migration (suppression import log) and campaign reporting (geo, device and reason columns on tracking events).

-- Where a suppression came from, so a migrated opt-out can be told apart from a live one.
alter table email_suppression add column source text;
alter table email_suppression add column note text;

-- One row per suppression/list file imported through the migration tools. The import pre-flight reads this to know
-- whether opt-out data was brought over before contacts were loaded.
create table suppression_import (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('unsubscribed', 'hard_bounce', 'soft_bounce', 'spam_complaint', 'crm_opt_out', 'mailing_list')),
  file_name text not null,
  list_id uuid references campaign_list(id) on delete set null,
  total_rows integer not null default 0,
  valid_emails integer not null default 0,
  invalid_rows integer not null default 0,
  newly_suppressed integer not null default 0,
  already_suppressed integer not null default 0,
  consent_withdrawn integer not null default 0,
  ignored integer not null default 0,
  list_members_added integer not null default 0,
  created_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  created_at timestamptz not null default now()
);
create index suppression_import_tenant_idx on suppression_import (tenant_id, created_at desc);
select kasuwa_enable_tenant_rls('suppression_import');

-- Reporting columns, filled when the open/click is recorded. The IP address itself is never stored: only the coarse
-- location derived from it (country, and city only when the deployment's geo source provides one).
alter table email_event add column country text;
alter table email_event add column region text;
alter table email_event add column city text;
alter table email_event add column device_type text;
alter table email_event add column os text;
alter table email_event add column email_client text;
alter table email_event add column is_apple_mpp boolean not null default false;
-- Bounce category / unsubscribe reason text, when the source supplied one.
alter table email_event add column reason text;
create index email_event_link_idx on email_event (tenant_id, link_code) where link_code is not null;
create index email_event_kind_idx on email_event (tenant_id, kind, created_at);
