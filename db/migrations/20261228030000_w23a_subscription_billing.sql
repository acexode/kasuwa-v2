-- Workspace subscription: the plan catalogue, each workspace's plan, and the invoices Kasuwa issues to the workspace
-- (plan charges and credit top-ups). Customer invoices for the workspace's own customers live in billing-docs.

-- Global catalogue (no tenant data), read by every workspace.
create table billing_plan (
  id text primary key,
  name text not null,
  description text not null default '',
  price_minor bigint not null check (price_minor >= 0),
  currency text not null default 'NGN',
  seats integer not null check (seats > 0),
  monthly_credits integer not null default 0,
  position integer not null default 0,
  is_active boolean not null default true
);
insert into billing_plan (id, name, description, price_minor, currency, seats, monthly_credits, position) values
  ('free',    'Free',    'For trying Kasuwa with a small team.',          0,         'NGN', 5,   0,      0),
  ('starter', 'Starter', 'Small teams selling every day.',                2500000,   'NGN', 10,  5000,   1),
  ('growth',  'Growth',  'Growing sales and support teams.',              7500000,   'NGN', 50,  25000,  2),
  ('scale',   'Scale',   'Contact centres and large sales organisations.', 25000000, 'NGN', 250, 100000, 3);

create table workspace_subscription (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  plan_id text not null references billing_plan(id),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  period_start timestamptz not null default now(),
  period_end timestamptz,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('workspace_subscription');

create table billing_invoice (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  number text not null,
  kind text not null check (kind in ('subscription', 'topup')),
  description text not null,
  plan_id text references billing_plan(id),
  credits numeric,
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null,
  status text not null default 'open' check (status in ('open', 'paid', 'void')),
  provider text not null,
  reference text not null unique,
  checkout_url text,
  issued_at timestamptz not null default now(),
  paid_at timestamptz,
  created_by uuid,
  unique (tenant_id, number)
);
create index billing_invoice_tenant_idx on billing_invoice (tenant_id, issued_at desc);
select kasuwa_enable_tenant_rls('billing_invoice');
