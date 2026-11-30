-- S6: campaigns, suppression, calendar and booking pages.

create table campaign_list (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('campaign_list');

create table campaign_list_member (
  tenant_id uuid not null references tenant(id) on delete cascade,
  list_id uuid not null references campaign_list(id) on delete cascade,
  email text not null,
  person_id uuid references person(id) on delete set null,
  merge_data jsonb not null default '{}',
  primary key (list_id, email)
);
select kasuwa_enable_tenant_rls('campaign_list_member');

create table unsubscribe_topic (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  description text,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('unsubscribe_topic');

create table message_campaign (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  subject text not null,
  body_html text not null,
  from_email text not null,
  from_name text,
  reply_to text,
  list_id uuid references campaign_list(id) on delete set null,
  topic_id uuid references unsubscribe_topic(id) on delete set null,
  sending_domain_id uuid references sending_domain(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  scheduled_at timestamptz,
  sent_at timestamptz,
  throttle_per_minute integer not null default 600,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('message_campaign');

create table campaign_delivery (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  campaign_id uuid not null references message_campaign(id) on delete cascade,
  email text not null,
  person_id uuid references person(id) on delete set null,
  merge_data jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'bounced', 'complained', 'suppressed', 'failed')),
  provider_message_id text,
  error text,
  sent_at timestamptz,
  opened_at timestamptz,
  clicked_at timestamptz,
  unsubscribed_at timestamptz,
  unique (campaign_id, email)
);
create index campaign_delivery_status_idx on campaign_delivery (campaign_id, status);
select kasuwa_enable_tenant_rls('campaign_delivery');

create table email_suppression (
  tenant_id uuid not null references tenant(id) on delete cascade,
  email text not null,
  reason text not null check (reason in ('bounce', 'complaint', 'unsubscribe', 'manual')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, email)
);
select kasuwa_enable_tenant_rls('email_suppression');

create table topic_unsubscribe (
  tenant_id uuid not null references tenant(id) on delete cascade,
  topic_id uuid not null references unsubscribe_topic(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (topic_id, email)
);
select kasuwa_enable_tenant_rls('topic_unsubscribe');

-- Calendar -------------------------------------------------------------------
create table calendar_channel (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  connected_account_id uuid not null references connected_account(id) on delete cascade,
  handle text not null,
  contact_auto_creation text not null default 'none' check (contact_auto_creation in ('as_participant_and_organizer', 'as_participant', 'as_organizer', 'none')),
  exclude_private boolean not null default true,
  is_sync_enabled boolean not null default true,
  sync_stage text not null default 'pending',
  sync_cursor text,
  failed_attempts integer not null default 0,
  throttle_until timestamptz,
  last_synced_at timestamptz,
  unique (connected_account_id, handle)
);
select kasuwa_enable_tenant_rls('calendar_channel');

create table calendar_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  channel_id uuid references calendar_channel(id) on delete cascade,
  external_id text,
  ical_uid text,
  title text not null default '',
  description text,
  location text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_all_day boolean not null default false,
  is_private boolean not null default false,
  is_canceled boolean not null default false,
  recurrence text,
  conference_url text,
  organizer_email text,
  source text not null default 'sync' check (source in ('sync', 'crm', 'booking')),
  created_by_member_id uuid references tenant_member(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index calendar_event_ext_uniq on calendar_event (channel_id, external_id) where channel_id is not null and external_id is not null;
create index calendar_event_time_idx on calendar_event (tenant_id, starts_at);
select kasuwa_enable_tenant_rls('calendar_event');

create table calendar_event_participant (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  event_id uuid not null references calendar_event(id) on delete cascade,
  email text not null,
  display_name text,
  is_organizer boolean not null default false,
  response text not null default 'needs_action' check (response in ('needs_action', 'accepted', 'declined', 'tentative')),
  person_id uuid references person(id) on delete set null,
  member_id uuid references tenant_member(id) on delete set null,
  unique (event_id, email)
);
create index cep_person_idx on calendar_event_participant (person_id);
select kasuwa_enable_tenant_rls('calendar_event_participant');

create table calendar_event_record_link (
  tenant_id uuid not null references tenant(id) on delete cascade,
  event_id uuid not null references calendar_event(id) on delete cascade,
  object text not null,
  record_id uuid not null,
  primary key (event_id, object, record_id)
);
select kasuwa_enable_tenant_rls('calendar_event_record_link');

create table booking_page (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  owner_member_id uuid references tenant_member(id) on delete cascade,
  slug text not null,
  title text not null,
  description text,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 480),
  buffer_before_minutes integer not null default 0,
  buffer_after_minutes integer not null default 0,
  min_notice_minutes integer not null default 60,
  max_days_ahead integer not null default 60,
  time_zone text not null default 'UTC',
  -- [{ "day": 0-6 (Sunday = 0), "start": "HH:MM", "end": "HH:MM" }]
  availability jsonb not null default '[]',
  conference boolean not null default false,
  host_email text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, slug)
);
select kasuwa_enable_tenant_rls('booking_page');

create table booking (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  page_id uuid not null references booking_page(id) on delete cascade,
  event_id uuid references calendar_event(id) on delete set null,
  guest_name text not null,
  guest_email text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at timestamptz not null default now()
);
create index booking_page_time_idx on booking (page_id, starts_at);
select kasuwa_enable_tenant_rls('booking');

-- Feedback webhooks identify a send by the provider message id and carry no tenant context.
create table delivery_ref (
  provider_message_id text primary key,
  tenant_id uuid not null references tenant(id) on delete cascade,
  delivery_id uuid not null references campaign_delivery(id) on delete cascade
);
select kasuwa_enable_tenant_rls('delivery_ref', false, 'programme_id', false);
