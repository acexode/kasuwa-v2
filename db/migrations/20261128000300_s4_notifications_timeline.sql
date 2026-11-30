-- S4: notifications, preferences, web push, timeline activity types and per-field audit opt-out.

create table notification (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  link text,
  data jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notification_member_idx on notification (tenant_id, member_id, created_at desc);
create index notification_unread_idx on notification (tenant_id, member_id) where read_at is null;
select kasuwa_enable_tenant_rls('notification');

create table notification_preference (
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  type text not null,
  channel text not null check (channel in ('in_app','web_push','email')),
  enabled boolean not null,
  primary key (member_id, type, channel)
);
select kasuwa_enable_tenant_rls('notification_preference');

create table push_subscription (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  unique (member_id, endpoint)
);
select kasuwa_enable_tenant_rls('push_subscription');

-- Registered timeline activity types (S5, S6, ... add their own through the registration API).
create table timeline_activity_type (
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  label text not null,
  icon text,
  registered_by text not null default 'core',
  primary key (tenant_id, name)
);
select kasuwa_enable_tenant_rls('timeline_activity_type');

-- Fields opted out of the timeline / audit diff.
alter table field_metadata add column if not exists audit_disabled boolean not null default false;
