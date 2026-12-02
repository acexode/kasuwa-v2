-- W23-C: payment matching rules that can be switched off one by one, and marketing blocked days.
create table payment_matching_rules (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  match_by_link boolean not null default true,
  match_by_reference boolean not null default true,
  suggest_matches boolean not null default true,
  send_receipts boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('payment_matching_rules');

-- Whole days marketing messages must not go out: weekdays (0 = Sunday .. 6 = Saturday) and one-off dates (YYYY-MM-DD).
alter table marketing_settings add column blocked_weekdays smallint[] not null default '{}';
alter table marketing_settings add column blocked_dates text[] not null default '{}';
