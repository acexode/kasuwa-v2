-- PO number and payment terms on invoices and quotes; automatic invoice reminders.
alter table invoice
  add column po_number text,
  add column payment_terms text check (payment_terms is null or payment_terms in ('DUE_ON_RECEIPT', 'NET_7', 'NET_14', 'NET_30', 'NET_60', 'CUSTOM')),
  add column payment_terms_days integer check (payment_terms_days is null or payment_terms_days between 0 and 365),
  add column reminders_enabled boolean not null default true;

alter table quote
  add column po_number text,
  add column payment_terms text check (payment_terms is null or payment_terms in ('DUE_ON_RECEIPT', 'NET_7', 'NET_14', 'NET_30', 'NET_60', 'CUSTOM')),
  add column payment_terms_days integer check (payment_terms_days is null or payment_terms_days between 0 and 365);

-- Per-workspace schedule: { enabled, sendHour, steps: [{ id, offsetDays, channel }] }. Null means the built-in defaults.
alter table commerce_setting add column invoice_reminders jsonb;

-- One row per automatic reminder actually attempted. The unique key makes the hourly job safe to repeat or overlap.
create table invoice_reminder (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  invoice_id uuid not null references invoice(id) on delete cascade,
  step_id text not null,
  offset_days integer not null,
  channel text not null check (channel in ('whatsapp', 'email')),
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'skipped')),
  scheduled_for timestamptz not null,
  sent_at timestamptz,
  message_id uuid,
  error text,
  opened_at timestamptz,
  created_at timestamptz not null default now(),
  unique (invoice_id, step_id)
);
create index invoice_reminder_invoice_idx on invoice_reminder (tenant_id, invoice_id);
select kasuwa_enable_tenant_rls('invoice_reminder');

-- Customer views are looked up by the 192-bit public token alone (the tenant is resolved from it).
-- invoice_public_token_uq already indexes it; nothing else is needed.
