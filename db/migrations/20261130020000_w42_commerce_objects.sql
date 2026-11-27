-- W4-2: tables of the commerce standard objects (see apps/api/src/modules/catalog/objects.ts).
-- Same base columns as every standard object so the generic records engine works on them.

create function w42_std_table(p_name text, p_columns text) returns void language plpgsql as $f$
begin
  execute format($t$
    create table %I (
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
      %s
    )$t$, p_name, p_columns);
  execute format('create index %I on %I (tenant_id, created_at desc, id desc) where deleted_at is null', p_name || '_list_idx', p_name);
  execute format('create index %I on %I (tenant_id, deleted_at) where deleted_at is not null', p_name || '_trash_idx', p_name);
  execute format('create index %I on %I (tenant_id, programme_id)', p_name || '_prog_idx', p_name);
  perform kasuwa_enable_tenant_rls(p_name::regclass, true);
end $f$;

-- Shared column groups, spelled out because plain SQL has no macros.
-- totals: subtotal, discount_total, tax_total, wht_total, total (money jsonb)
-- line:   product_id ... taxes, is_bundle_parent

select w42_std_table('product', $c$
  name text not null default '', sku text, family text, unit text, description text,
  tax_category text not null default 'STANDARD', is_active boolean not null default true,
  kind text not null default 'PRODUCT', parent_product_id uuid references product(id) on delete set null,
  variant_attributes jsonb, bundle_type text, bundle_components jsonb, list_price jsonb
$c$);
create unique index product_sku_uq on product (tenant_id, sku) where sku is not null and deleted_at is null;
create index product_parent_idx on product (parent_product_id);

select w42_std_table('price_book', $c$
  name text not null default '', currency text not null default 'NGN', segment text, valid_from date, valid_to date,
  is_standard boolean not null default false, is_active boolean not null default true
$c$);

select w42_std_table('price_book_entry', $c$
  price_book_id uuid not null references price_book(id) on delete cascade,
  product_id uuid not null references product(id) on delete cascade,
  unit_price jsonb, is_active boolean not null default true
$c$);
create unique index price_book_entry_uq on price_book_entry (price_book_id, product_id) where deleted_at is null;
create index price_book_entry_product_idx on price_book_entry (product_id);

select w42_std_table('discount_schedule', $c$
  name text not null default '', mode text not null default 'VOLUME',
  product_id uuid references product(id) on delete cascade, tiers jsonb, is_active boolean not null default true
$c$);
create index discount_schedule_product_idx on discount_schedule (product_id);

select w42_std_table('product_rule', $c$
  name text not null default '', rule_type text not null default 'REQUIRES',
  product_id uuid not null references product(id) on delete cascade,
  target_product_id uuid not null references product(id) on delete cascade,
  message text, is_active boolean not null default true
$c$);

select w42_std_table('tax_rule', $c$
  name text not null default '', code text not null default 'VAT', kind text not null default 'VAT',
  tax_category text not null default 'STANDARD', rate_bps integer not null default 750, is_active boolean not null default true
$c$);

select w42_std_table('opportunity_product', $c$
  opportunity_id uuid not null references opportunity(id) on delete cascade,
  product_id uuid references product(id) on delete set null,
  description text, quantity numeric not null default 1, unit_price jsonb, discount_pct numeric not null default 0, line_total jsonb
$c$);
create index opportunity_product_opp_idx on opportunity_product (opportunity_id);

select w42_std_table('quote', $c$
  name text not null default '', quote_number text,
  opportunity_id uuid references opportunity(id) on delete set null,
  company_id uuid references company(id) on delete set null,
  contact_id uuid references person(id) on delete set null,
  status text not null default 'DRAFT', version integer not null default 1, root_quote_id uuid, supersedes_quote_id uuid,
  expiry_date date, currency text not null default 'NGN', price_book_id uuid references price_book(id) on delete set null,
  base_currency text, fx_rate numeric, fx_rate_date date,
  tax_inclusive boolean not null default false, apply_wht boolean not null default false,
  subtotal jsonb, discount_total jsonb, tax_total jsonb, wht_total jsonb, total jsonb,
  max_discount_pct numeric, public_token text, sent_at timestamptz, responded_at timestamptz, response_note text,
  approval_request_id uuid, terms text
$c$);
create unique index quote_number_uq on quote (tenant_id, quote_number) where quote_number is not null;
create unique index quote_public_token_uq on quote (public_token) where public_token is not null;
create index quote_opp_idx on quote (opportunity_id);

select w42_std_table('quote_line', $c$
  quote_id uuid not null references quote(id) on delete cascade,
  product_id uuid references product(id) on delete set null, parent_line_id uuid, description text,
  quantity numeric not null default 1, unit_price jsonb, discount_pct numeric not null default 0, discount_amount jsonb,
  tax_category text default 'STANDARD', line_subtotal jsonb, line_tax jsonb, line_total jsonb, taxes jsonb,
  is_bundle_parent boolean not null default false
$c$);
create index quote_line_quote_idx on quote_line (quote_id);

select w42_std_table('sales_order', $c$
  order_number text,
  quote_id uuid references quote(id) on delete set null, opportunity_id uuid references opportunity(id) on delete set null,
  company_id uuid references company(id) on delete set null, contact_id uuid references person(id) on delete set null,
  status text not null default 'DRAFT', order_date date, currency text not null default 'NGN',
  tax_inclusive boolean not null default false, apply_wht boolean not null default false,
  subtotal jsonb, discount_total jsonb, tax_total jsonb, wht_total jsonb, total jsonb, notes text
$c$);
create unique index sales_order_number_uq on sales_order (tenant_id, order_number) where order_number is not null;

select w42_std_table('sales_order_line', $c$
  sales_order_id uuid not null references sales_order(id) on delete cascade,
  product_id uuid references product(id) on delete set null, parent_line_id uuid, description text,
  quantity numeric not null default 1, unit_price jsonb, discount_pct numeric not null default 0, discount_amount jsonb,
  tax_category text default 'STANDARD', line_subtotal jsonb, line_tax jsonb, line_total jsonb, taxes jsonb,
  is_bundle_parent boolean not null default false
$c$);
create index sales_order_line_order_idx on sales_order_line (sales_order_id);

select w42_std_table('purchase_order', $c$
  po_number text, vendor_id uuid references company(id) on delete set null, vendor_name text,
  status text not null default 'DRAFT', order_date date, expected_date date, currency text not null default 'NGN',
  tax_inclusive boolean not null default false, apply_wht boolean not null default false,
  subtotal jsonb, discount_total jsonb, tax_total jsonb, wht_total jsonb, total jsonb, notes text
$c$);
create unique index purchase_order_number_uq on purchase_order (tenant_id, po_number) where po_number is not null;

select w42_std_table('purchase_order_line', $c$
  purchase_order_id uuid not null references purchase_order(id) on delete cascade,
  product_id uuid references product(id) on delete set null, parent_line_id uuid, description text,
  quantity numeric not null default 1, unit_price jsonb, discount_pct numeric not null default 0, discount_amount jsonb,
  tax_category text default 'STANDARD', line_subtotal jsonb, line_tax jsonb, line_total jsonb, taxes jsonb,
  is_bundle_parent boolean not null default false
$c$);
create index purchase_order_line_po_idx on purchase_order_line (purchase_order_id);

select w42_std_table('subscription', $c$
  name text not null default '', company_id uuid references company(id) on delete set null,
  contact_id uuid references person(id) on delete set null,
  plan_product_id uuid not null references product(id) on delete restrict,
  quantity numeric not null default 1, unit_price jsonb, currency text not null default 'NGN',
  interval text not null default 'MONTHLY', interval_count integer not null default 1,
  start_date date, next_bill_date date, end_date date, status text not null default 'ACTIVE',
  tax_inclusive boolean not null default false, last_invoice_id uuid, payment_terms_days integer not null default 14
$c$);
create index subscription_due_idx on subscription (tenant_id, next_bill_date) where status = 'ACTIVE' and deleted_at is null;

select w42_std_table('invoice', $c$
  invoice_number text, kind text not null default 'INVOICE', status text not null default 'DRAFT',
  company_id uuid references company(id) on delete set null, contact_id uuid references person(id) on delete set null,
  sales_order_id uuid references sales_order(id) on delete set null, quote_id uuid references quote(id) on delete set null,
  subscription_id uuid, credited_invoice_id uuid, issue_date date, due_date date, currency text not null default 'NGN',
  tax_inclusive boolean not null default false, apply_wht boolean not null default false,
  subtotal jsonb, discount_total jsonb, tax_total jsonb, wht_total jsonb, total jsonb, amount_paid jsonb, balance_due jsonb,
  public_token text, irn text, qr_payload text, e_invoice_status text not null default 'NOT_SUBMITTED', notes text
$c$);
create unique index invoice_number_uq on invoice (tenant_id, invoice_number) where invoice_number is not null;
create unique index invoice_public_token_uq on invoice (public_token) where public_token is not null;
create index invoice_company_idx on invoice (company_id);
create index invoice_due_idx on invoice (tenant_id, due_date) where deleted_at is null;

select w42_std_table('invoice_line', $c$
  invoice_id uuid not null references invoice(id) on delete cascade,
  product_id uuid references product(id) on delete set null, parent_line_id uuid, description text,
  quantity numeric not null default 1, unit_price jsonb, discount_pct numeric not null default 0, discount_amount jsonb,
  tax_category text default 'STANDARD', line_subtotal jsonb, line_tax jsonb, line_total jsonb, taxes jsonb,
  is_bundle_parent boolean not null default false
$c$);
create index invoice_line_invoice_idx on invoice_line (invoice_id);

select w42_std_table('payment', $c$
  invoice_id uuid references invoice(id) on delete set null, amount jsonb, provider text, reference text,
  status text not null default 'PENDING', method text, paid_at timestamptz, payer_email text, raw jsonb, payment_link_id uuid
$c$);
create unique index payment_reference_uq on payment (tenant_id, provider, reference) where reference is not null;
create index payment_invoice_idx on payment (invoice_id);

select w42_std_table('payment_link', $c$
  invoice_id uuid references invoice(id) on delete set null, quote_id uuid references quote(id) on delete set null,
  amount jsonb, provider text, reference text, url text, status text not null default 'ACTIVE', expires_at timestamptz
$c$);
create unique index payment_link_reference_uq on payment_link (tenant_id, reference) where reference is not null;

drop function w42_std_table(text, text);

-- Per-tenant commerce settings (tax defaults, numbering, discount approval).
create table commerce_setting (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  default_currency text not null default 'NGN',
  tax_inclusive boolean not null default false,
  payment_terms_days integer not null default 14,
  quote_validity_days integer not null default 30,
  quote_prefix text not null default 'Q-', order_prefix text not null default 'SO-',
  po_prefix text not null default 'PO-', invoice_prefix text not null default 'INV-', credit_note_prefix text not null default 'CN-',
  number_padding integer not null default 5,
  discount_threshold_pct numeric,
  discount_approval_process_id uuid,
  default_payment_provider text not null default 'log',
  einvoice_provider text not null default 'log',
  seller_tin text,
  updated_at timestamptz not null default now()
);

-- Gapless-per-kind document counters. The row is locked by the increment, so numbers never repeat.
create table commerce_counter (
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null,
  last_value bigint not null default 0,
  primary key (tenant_id, kind)
);

-- Whether the opportunity amount follows its line items or was typed by hand.
create table commerce_opportunity_setting (
  tenant_id uuid not null references tenant(id) on delete cascade,
  opportunity_id uuid not null references opportunity(id) on delete cascade,
  amount_override boolean not null default false,
  primary key (tenant_id, opportunity_id)
);

-- Payment gateway credentials per tenant. Secrets are AES-GCM encrypted by EncryptionService.
create table payment_provider_config (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  provider text not null,
  secret_enc text,
  public_key text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, provider)
);

-- Every webhook delivery, deduplicated by provider event id, so replays are no-ops.
create table payment_webhook_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  provider text not null,
  event_id text not null,
  outcome text not null,
  payload jsonb,
  received_at timestamptz not null default now(),
  unique (tenant_id, provider, event_id)
);

create table einvoice_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  invoice_id uuid not null references invoice(id) on delete cascade,
  provider text not null,
  status text not null,
  irn text,
  request jsonb,
  response jsonb,
  created_at timestamptz not null default now()
);
create index einvoice_submission_invoice_idx on einvoice_submission (invoice_id);

select kasuwa_enable_tenant_rls('commerce_setting');
select kasuwa_enable_tenant_rls('commerce_counter');
select kasuwa_enable_tenant_rls('commerce_opportunity_setting');
select kasuwa_enable_tenant_rls('payment_provider_config');
select kasuwa_enable_tenant_rls('payment_webhook_event');
select kasuwa_enable_tenant_rls('einvoice_submission');
