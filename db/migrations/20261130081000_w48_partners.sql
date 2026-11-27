-- W4-8: partner portal (deal registration, lead distribution, MDF, assets).
create table deal_registration (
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
  partner_id uuid not null references partner(id) on delete cascade,
  submitted_by uuid,
  customer_name text not null default '',
  customer_domain text,
  customer_contact_name text,
  customer_email text,
  company_id uuid references company(id) on delete set null,
  amount jsonb,
  expected_close_date date,
  status text not null default 'DRAFT',
  conflicts jsonb not null default '[]',
  approval_request_id uuid,
  decision_reason text,
  decided_at timestamptz,
  expires_at timestamptz,
  opportunity_id uuid references opportunity(id) on delete set null,
  notes text
);
create table mdf_request (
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
  title text not null default '',
  partner_id uuid not null references partner(id) on delete cascade,
  submitted_by uuid,
  activity_type text,
  description text,
  budget jsonb,
  planned_start date,
  planned_end date,
  status text not null default 'DRAFT',
  approved_amount jsonb,
  claim_amount jsonb,
  claim_notes text,
  claim_evidence jsonb not null default '[]',
  claim_submitted_at timestamptz,
  approval_request_id uuid,
  decision_reason text,
  claim_decision_reason text
);
create table partner_asset (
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
  category text,
  file_id uuid,
  url text,
  min_tier text not null default 'REGISTERED',
  is_published boolean not null default true
);
do $$
declare t text;
begin
  foreach t in array array['deal_registration', 'mdf_request', 'partner_asset'] loop
    execute format('create index %I on %I (tenant_id, created_at desc, id desc) where deleted_at is null', t || '_list_idx', t);
    execute format('create index %I on %I (tenant_id, deleted_at) where deleted_at is not null', t || '_trash_idx', t);
    execute format('create index %I on %I (tenant_id, programme_id)', t || '_prog_idx', t);
    perform kasuwa_enable_tenant_rls(t::regclass, true);
  end loop;
end $$;
create index deal_registration_partner_idx on deal_registration (tenant_id, partner_id, status);
create index deal_registration_customer_idx on deal_registration (tenant_id, lower(customer_name));
create index mdf_request_partner_idx on mdf_request (tenant_id, partner_id, status);

create table partner_lead_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  position integer not null default 0,
  is_active boolean not null default true,
  criteria jsonb,
  method text not null default 'round_robin' check (method in ('round_robin', 'tier_weighted', 'first_available')),
  partner_ids jsonb not null default '[]',
  min_tier text,
  accept_hours integer not null default 24 check (accept_hours between 1 and 720),
  max_attempts integer not null default 3,
  cursor integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('partner_lead_rule'::regclass);

create table partner_lead_assignment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  rule_id uuid references partner_lead_rule(id) on delete set null,
  partner_id uuid references partner(id) on delete cascade,
  lead_id uuid,
  lead jsonb not null default '{}',
  status text not null default 'OFFERED' check (status in ('OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'UNASSIGNED')),
  attempt integer not null default 1,
  tried_partner_ids jsonb not null default '[]',
  offered_at timestamptz not null default now(),
  due_at timestamptz,
  responded_at timestamptz,
  responded_by uuid,
  reject_reason text,
  created_at timestamptz not null default now()
);
create index partner_lead_assignment_partner_idx on partner_lead_assignment (tenant_id, partner_id, status);
create index partner_lead_assignment_due_idx on partner_lead_assignment (tenant_id, status, due_at);
select kasuwa_enable_tenant_rls('partner_lead_assignment'::regclass);
