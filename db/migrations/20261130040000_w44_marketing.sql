-- W4-4: marketing automation (segments, journeys, sequences, scoring, forms, landing pages, attribution, A/B, broadcasts, events, visitor tracking).
-- Standard-object tables carry the base columns so the generic records engine serves them; the rest are module tables with RLS.

-- ---- standard objects ---------------------------------------------------------------------------------------
create table segment (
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
  object_type text not null default 'person',
  rules jsonb not null default '{}',
  mode text not null default 'live',
  refresh_minutes integer not null default 60,
  last_materialised_at timestamptz,
  member_count integer not null default 0,
  contactable_count integer not null default 0
);
select kasuwa_enable_tenant_rls('segment', true);

create table journey (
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
  status text not null default 'draft',
  entry jsonb not null default '{}',
  definition jsonb not null default '{"start":null,"steps":[]}',
  goal jsonb,
  exit_criteria jsonb,
  allow_reenrol boolean not null default false
);
select kasuwa_enable_tenant_rls('journey', true);

create table marketing_form (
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
  slug text not null default '',
  status text not null default 'draft',
  target text not null default 'lead',
  fields jsonb not null default '[]',
  settings jsonb not null default '{}',
  submit_count integer not null default 0
);
create unique index marketing_form_slug_idx on marketing_form (tenant_id, slug) where deleted_at is null and slug <> '';
select kasuwa_enable_tenant_rls('marketing_form', true);

create table landing_page (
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
  slug text not null default '',
  status text not null default 'draft',
  title text not null default '',
  blocks jsonb not null default '[]',
  form_id uuid references marketing_form(id) on delete set null,
  view_count integer not null default 0
);
create unique index landing_page_slug_idx on landing_page (tenant_id, slug) where deleted_at is null and slug <> '';
select kasuwa_enable_tenant_rls('landing_page', true);

create table marketing_event (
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
  kind text not null default 'in_person',
  status text not null default 'planned',
  starts_at timestamptz,
  ends_at timestamptz,
  location text,
  join_url text,
  capacity integer,
  form_id uuid references marketing_form(id) on delete set null
);
select kasuwa_enable_tenant_rls('marketing_event', true);

create table event_registration (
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
  event_id uuid not null references marketing_event(id) on delete cascade,
  person_id uuid references person(id) on delete set null,
  email text not null default '',
  full_name text not null default '',
  status text not null default 'registered',
  checked_in_at timestamptz
);
create unique index event_registration_uq on event_registration (event_id, email) where deleted_at is null;
select kasuwa_enable_tenant_rls('event_registration', true);

create table sequence (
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
  status text not null default 'draft',
  steps jsonb not null default '[]',
  settings jsonb not null default '{}'
);
select kasuwa_enable_tenant_rls('sequence', true);

-- ---- segments -----------------------------------------------------------------------------------------------
create table segment_member (
  tenant_id uuid not null references tenant(id) on delete cascade,
  segment_id uuid not null references segment(id) on delete cascade,
  record_id uuid not null,
  added_at timestamptz not null default now(),
  contactable boolean not null default true,
  exclusion_reason text,
  primary key (segment_id, record_id)
);
select kasuwa_enable_tenant_rls('segment_member');

create table segment_membership_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  segment_id uuid not null references segment(id) on delete cascade,
  record_id uuid not null,
  kind text not null check (kind in ('join', 'leave')),
  reason text,
  occurred_at timestamptz not null default now()
);
create index segment_membership_event_idx on segment_membership_event (segment_id, occurred_at desc);
select kasuwa_enable_tenant_rls('segment_membership_event');

-- ---- journeys -----------------------------------------------------------------------------------------------
create table journey_enrolment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  journey_id uuid not null references journey(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'completed', 'goal_reached', 'exited')),
  current_step text,
  next_run_at timestamptz,
  wait_event jsonb,
  wait_deadline timestamptz,
  history jsonb not null default '[]',
  exit_reason text,
  entered_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index journey_enrolment_active_uq on journey_enrolment (journey_id, person_id) where status = 'active';
create index journey_enrolment_due_idx on journey_enrolment (tenant_id, next_run_at) where status = 'active';
select kasuwa_enable_tenant_rls('journey_enrolment');

create table journey_send (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  journey_id uuid references journey(id) on delete cascade,
  enrolment_id uuid,
  step_id text,
  person_id uuid references person(id) on delete set null,
  channel text not null,
  to_address text not null,
  status text not null default 'sent',
  sent_at timestamptz not null default now()
);
create index journey_send_enrolment_idx on journey_send (enrolment_id);
select kasuwa_enable_tenant_rls('journey_send');

-- ---- sequences ----------------------------------------------------------------------------------------------
create table sequence_enrolment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  sequence_id uuid not null references sequence(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  owner_member_id uuid references tenant_member(id) on delete set null,
  account_id uuid,
  status text not null default 'active' check (status in ('active', 'replied', 'completed', 'stopped')),
  step_index integer not null default 0,
  next_due_at timestamptz,
  stop_reason text,
  enrolled_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index sequence_enrolment_active_uq on sequence_enrolment (sequence_id, person_id) where status = 'active';
create index sequence_enrolment_due_idx on sequence_enrolment (tenant_id, next_due_at) where status = 'active';
select kasuwa_enable_tenant_rls('sequence_enrolment');

create table sequence_task (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  enrolment_id uuid not null references sequence_enrolment(id) on delete cascade,
  person_id uuid references person(id) on delete cascade,
  assignee_member_id uuid references tenant_member(id) on delete set null,
  kind text not null check (kind in ('call', 'manual')),
  title text not null,
  due_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'done', 'skipped')),
  completed_at timestamptz
);
create index sequence_task_assignee_idx on sequence_task (tenant_id, assignee_member_id, status);
select kasuwa_enable_tenant_rls('sequence_task');

create table sequence_send_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  enrolment_id uuid references sequence_enrolment(id) on delete cascade,
  person_id uuid references person(id) on delete set null,
  account_id uuid,
  channel text not null,
  step_index integer not null,
  sent_at timestamptz not null default now()
);
create index sequence_send_log_account_idx on sequence_send_log (tenant_id, account_id, sent_at);
select kasuwa_enable_tenant_rls('sequence_send_log');

-- ---- scoring ------------------------------------------------------------------------------------------------
create table scoring_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('demographic', 'engagement')),
  object_type text not null default 'person',
  condition jsonb not null default '{}',
  event_type text,
  points integer not null,
  max_occurrences integer,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('scoring_rule');

create table scoring_config (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  decay_half_life_days integer not null default 30,
  grades jsonb not null default '[{"grade":"A","min":80},{"grade":"B","min":50},{"grade":"C","min":20},{"grade":"D","min":0}]',
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('scoring_config');

create table marketing_activity (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  kind text not null,
  ref_type text,
  ref_id text,
  detail jsonb not null default '{}',
  occurred_at timestamptz not null default now()
);
create unique index marketing_activity_ref_uq on marketing_activity (tenant_id, kind, ref_type, ref_id) where ref_id is not null;
create index marketing_activity_person_idx on marketing_activity (tenant_id, person_id, occurred_at desc);
select kasuwa_enable_tenant_rls('marketing_activity');

create table lead_score (
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  score integer not null default 0,
  grade text,
  breakdown jsonb not null default '[]',
  computed_at timestamptz not null default now(),
  primary key (tenant_id, person_id)
);
select kasuwa_enable_tenant_rls('lead_score');

-- ---- forms, visitors, attribution ---------------------------------------------------------------------------
create table form_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  form_id uuid not null references marketing_form(id) on delete cascade,
  person_id uuid references person(id) on delete set null,
  data jsonb not null default '{}',
  utm jsonb not null default '{}',
  consent jsonb not null default '{}',
  visitor_id text,
  outcome jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index form_submission_form_idx on form_submission (form_id, created_at desc);
select kasuwa_enable_tenant_rls('form_submission');

create table marketing_site (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  site_key text not null unique,
  created_at timestamptz not null default now()
);
-- Not forced: the public tracking beacon resolves the tenant from the site key on the owner pool (same pattern as short_link).
select kasuwa_enable_tenant_rls('marketing_site', false, 'programme_id', false);

create table web_visitor (
  tenant_id uuid not null references tenant(id) on delete cascade,
  visitor_id text not null,
  person_id uuid references person(id) on delete set null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (tenant_id, visitor_id)
);
create index web_visitor_person_idx on web_visitor (tenant_id, person_id);
select kasuwa_enable_tenant_rls('web_visitor');

create table page_view (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  visitor_id text not null,
  person_id uuid references person(id) on delete set null,
  url text not null,
  path text not null,
  title text,
  referrer text,
  utm jsonb not null default '{}',
  occurred_at timestamptz not null default now()
);
create index page_view_visitor_idx on page_view (tenant_id, visitor_id, occurred_at desc);
create index page_view_person_idx on page_view (tenant_id, person_id, occurred_at desc);
select kasuwa_enable_tenant_rls('page_view');

create table marketing_touch (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  visitor_id text,
  source text,
  medium text,
  campaign text,
  term text,
  content text,
  channel text not null default 'web',
  ref_type text,
  ref_id text,
  touched_at timestamptz not null default now()
);
create index marketing_touch_person_idx on marketing_touch (tenant_id, person_id, touched_at);
select kasuwa_enable_tenant_rls('marketing_touch');

-- ---- A/B tests (S6 campaign extension) ----------------------------------------------------------------------
create table campaign_variant (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  campaign_id uuid not null references message_campaign(id) on delete cascade,
  label text not null,
  subject text not null,
  body_html text not null,
  percent integer not null check (percent between 1 and 100)
);
select kasuwa_enable_tenant_rls('campaign_variant');

create table campaign_ab_test (
  campaign_id uuid primary key references message_campaign(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  test_percent integer not null check (test_percent between 1 and 100),
  winner_metric text not null default 'open' check (winner_metric in ('open', 'click')),
  winner_after_hours integer not null default 4,
  status text not null default 'draft' check (status in ('draft', 'testing', 'decided')),
  winner_variant_id uuid references campaign_variant(id) on delete set null,
  started_at timestamptz,
  decided_at timestamptz
);
select kasuwa_enable_tenant_rls('campaign_ab_test');

alter table campaign_delivery add column variant_id uuid references campaign_variant(id) on delete set null;
alter table campaign_delivery add column held boolean not null default false;

-- ---- broadcasts (WhatsApp / SMS) ----------------------------------------------------------------------------
create table broadcast (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  channel text not null check (channel in ('whatsapp', 'sms')),
  segment_id uuid references segment(id) on delete set null,
  template jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  scheduled_at timestamptz,
  estimate jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
select kasuwa_enable_tenant_rls('broadcast');

create table broadcast_delivery (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  broadcast_id uuid not null references broadcast(id) on delete cascade,
  person_id uuid references person(id) on delete set null,
  phone text not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  reason text,
  not_before timestamptz,
  provider_message_id text,
  sent_at timestamptz,
  unique (broadcast_id, phone)
);
create index broadcast_delivery_queue_idx on broadcast_delivery (broadcast_id, status);
select kasuwa_enable_tenant_rls('broadcast_delivery');

create table optout_keyword (
  tenant_id uuid not null references tenant(id) on delete cascade,
  keyword text not null,
  primary key (tenant_id, keyword)
);
select kasuwa_enable_tenant_rls('optout_keyword');

create table marketing_optout (
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel text not null,
  phone text not null,
  person_id uuid references person(id) on delete set null,
  keyword text,
  created_at timestamptz not null default now(),
  primary key (tenant_id, channel, phone)
);
select kasuwa_enable_tenant_rls('marketing_optout');

create table broadcast_rate (
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'sms')),
  calling_code text not null,
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null,
  primary key (tenant_id, channel, calling_code)
);
select kasuwa_enable_tenant_rls('broadcast_rate');
