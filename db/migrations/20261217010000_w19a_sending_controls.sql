-- W19-A: marketing sending controls (frequency cap, budgets, per-person send time, email broadcasts, event reminders and costs).

-- One row per workspace. Budgets are monthly, in minor units of the workspace currency, keyed by channel.
create table marketing_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  frequency_cap_enabled boolean not null default true,
  frequency_cap_max integer not null default 3 check (frequency_cap_max between 1 and 50),
  budgets jsonb not null default '{}',
  updated_by uuid,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('marketing_settings');

-- Every marketing message that actually went out. The frequency cap and the monthly spend read this; test sends and transactional messages never write here.
create table marketing_send_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'sms', 'email')),
  source text not null check (source in ('broadcast', 'journey', 'sequence', 'event_reminder', 'ab_test')),
  source_id uuid,
  sent_at timestamptz not null default now()
);
create index marketing_send_log_person_idx on marketing_send_log (tenant_id, person_id, sent_at desc);
create index marketing_send_log_channel_idx on marketing_send_log (tenant_id, channel, sent_at);
select kasuwa_enable_tenant_rls('marketing_send_log');

-- Costs get a note ("catering for 80 guests").
alter table marketing_cost add column if not exists note text;

-- Broadcasts: email channel, per-person send time and event audiences.
alter table broadcast drop constraint if exists broadcast_channel_check;
alter table broadcast add constraint broadcast_channel_check check (channel in ('whatsapp', 'sms', 'email'));
alter table broadcast add column if not exists best_time boolean not null default false;
alter table broadcast add column if not exists event_audience jsonb;
-- Email broadcasts send through a hidden campaign so tracking, unsubscribe and bounce handling are the campaign ones.
alter table message_campaign add column if not exists broadcast_id uuid references broadcast(id) on delete cascade;
create index if not exists message_campaign_broadcast_idx on message_campaign (broadcast_id) where broadcast_id is not null;

-- Email A/B tests: the same confidence bar as the channel A/B engine, and a deadline after which a test with no clear winner ends.
alter table campaign_ab_test add column if not exists confidence_threshold integer not null default 95;
alter table campaign_ab_test add constraint campaign_ab_test_confidence_check check (confidence_threshold in (90, 95, 99));
alter table campaign_ab_test add column if not exists deadline_hours integer not null default 24 check (deadline_hours between 0 and 336);
alter table campaign_ab_test drop constraint if exists campaign_ab_test_status_check;
alter table campaign_ab_test add constraint campaign_ab_test_status_check check (status in ('draft', 'testing', 'decided', 'no_winner'));

-- Event reminders carry their own message and are sent per registration.
alter table event_reminder add column if not exists subject text;
alter table event_reminder add column if not exists body text;
alter table event_reminder add column if not exists template_name text;
alter table event_reminder add column if not exists template_language text not null default 'en';
alter table event_reminder add column if not exists skipped_count integer not null default 0;
alter table event_reminder add column if not exists sent_at timestamptz;

create table event_reminder_delivery (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  reminder_id uuid not null references event_reminder(id) on delete cascade,
  registration_id uuid not null,
  person_id uuid references person(id) on delete set null,
  status text not null check (status in ('sent', 'skipped', 'failed')),
  reason text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  unique (reminder_id, registration_id)
);
select kasuwa_enable_tenant_rls('event_reminder_delivery');
