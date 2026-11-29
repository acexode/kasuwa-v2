-- W18-B: sequences, forms and events screens.

-- Form views (hosted page loads and embed loads), so the forms list can show views and conversion over a period.
create table if not exists form_view (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  form_id uuid not null references marketing_form(id) on delete cascade,
  source text not null default 'hosted' check (source in ('hosted', 'embed')),
  origin text,
  viewed_at timestamptz not null default now()
);
create index if not exists form_view_form_idx on form_view (form_id, viewed_at desc);
select kasuwa_enable_tenant_rls('form_view');

-- Sequence sends keep the ids that engagement (opens, reads) is read back from.
alter table sequence_send_log add column if not exists message_id uuid;
alter table sequence_send_log add column if not exists provider_message_id text;

-- Events: who hosts, when registration closes, and how each person registered.
alter table marketing_event add column if not exists host_name text;
alter table marketing_event add column if not exists registration_closes_at timestamptz;
alter table event_registration add column if not exists channel text;
alter table event_registration add column if not exists source text;

-- Reminders and invitations that go to an event's registrants.
create table if not exists event_reminder (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  event_id uuid not null references marketing_event(id) on delete cascade,
  title text not null,
  channel text not null check (channel in ('whatsapp', 'sms', 'email')),
  audience text not null default 'registered' check (audience in ('registered', 'confirmed', 'checked_in')),
  trigger text not null default 'scheduled' check (trigger in ('on_registration', 'scheduled')),
  send_at timestamptz,
  sent_count integer not null default 0,
  read_count integer not null default 0,
  status text not null default 'scheduled' check (status in ('scheduled', 'sent')),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists event_reminder_event_idx on event_reminder (event_id, position);
select kasuwa_enable_tenant_rls('event_reminder');

-- Which step of the sequence created a task, so each step card can show created / done / due.
alter table sequence_task add column if not exists step_index integer;
