-- One daily summary email per member per local day. The insert is the claim, so two workers cannot both send.
create table daily_summary_sent (
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  sent_on date not null,
  item_count integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (member_id, sent_on)
);
select kasuwa_enable_tenant_rls('daily_summary_sent');
