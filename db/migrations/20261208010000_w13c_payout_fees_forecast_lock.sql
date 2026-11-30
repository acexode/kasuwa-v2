-- W13-C: provider fees and the settlement account behind the Next payout card; forecast submission lock, reopen and reminders.

-- The fee a provider charged on a payment, in minor units. PROVIDER = reported by the gateway, CALCULATED = from the fee terms below.
alter table payment add column fee_minor bigint check (fee_minor is null or fee_minor >= 0);
alter table payment add column fee_source text check (fee_source is null or fee_source in ('PROVIDER', 'CALCULATED'));

-- Fee terms per connection: percent (basis points, 150 = 1.5%) plus a flat fee, optionally capped. Used when the gateway reports no fee.
alter table payment_provider_config add column fee_percent_bps integer not null default 0 check (fee_percent_bps between 0 and 10000);
alter table payment_provider_config add column fee_flat_minor bigint not null default 0 check (fee_flat_minor >= 0);
alter table payment_provider_config add column fee_cap_minor bigint check (fee_cap_minor is null or fee_cap_minor >= 0);

-- Where payouts land. Bank name and the last four digits only: full account numbers are never stored.
create table payment_settlement (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  bank_name text not null check (length(bank_name) between 1 and 80),
  account_last4 text not null check (account_last4 ~ '^[0-9]{4}$'),
  payout_time text not null default '06:00' check (payout_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  payout_days text not null default 'DAILY' check (payout_days in ('DAILY', 'WEEKDAYS')),
  time_zone text not null default 'Africa/Lagos',
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('payment_settlement');

-- Default lock: the chosen weekday and time, on or after "weeks before the period ends". 0 = Sunday .. 6 = Saturday.
alter table forecast_setting add column lock_weekday integer not null default 5 check (lock_weekday between 0 and 6);
alter table forecast_setting add column lock_time text not null default '17:00' check (lock_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
alter table forecast_setting add column lock_weeks_before_end integer not null default 4 check (lock_weeks_before_end between 0 and 52);
alter table forecast_setting add column reminder_hours integer not null default 48 check (reminder_hours between 1 and 336);
alter table forecast_setting add column lock_time_zone text not null default 'Africa/Lagos';

-- Per-period lock: an admin may fix a date (lock_at), and a manager may reopen a locked period until reopened_until.
create table forecast_period_lock (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  period_id uuid not null references fiscal_period(id) on delete cascade,
  lock_at timestamptz,
  reopened_until timestamptz,
  reopened_by uuid,
  reopened_at timestamptz,
  reopen_reason text,
  updated_at timestamptz not null default now()
);
create unique index forecast_period_lock_uq on forecast_period_lock (tenant_id, period_id);
select kasuwa_enable_tenant_rls('forecast_period_lock');

-- One row per reminder sent, so the job never nags twice in a day and the Forecast screen can say "Reminder sent today".
create table forecast_reminder (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  period_id uuid not null references fiscal_period(id) on delete cascade,
  member_id uuid not null,
  sent_at timestamptz not null default now()
);
create index forecast_reminder_idx on forecast_reminder (tenant_id, period_id, member_id, sent_at desc);
select kasuwa_enable_tenant_rls('forecast_reminder');
