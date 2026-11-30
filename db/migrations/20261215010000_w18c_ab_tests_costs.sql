-- W18-C: A/B tests on broadcast channels (WhatsApp / SMS) and marketing spend entries for attribution.

create table ab_test (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  channel text not null check (channel in ('whatsapp', 'sms')),
  -- What differs between the versions; only a label for the list ("Message body", "Language", "Send time"...).
  variable text not null default 'body' check (variable in ('body', 'language', 'send_time', 'offer', 'other')),
  segment_id uuid references segment(id) on delete set null,
  -- Share of the audience that takes part in the test, split evenly across the versions; the rest wait for the winner.
  test_percent integer not null default 20 check (test_percent between 1 and 100),
  metric text not null default 'reply' check (metric in ('reply', 'read', 'bought')),
  measure_hours integer not null default 4 check (measure_hours between 1 and 168),
  -- The bar a result must clear before a winner is called, in percent.
  confidence_threshold integer not null default 95 check (confidence_threshold in (90, 95, 99)),
  auto_send_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'testing', 'done')),
  winner_variant_id uuid,
  started_at timestamptz,
  ended_at timestamptz,
  winner_sent_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ab_test_status_idx on ab_test (tenant_id, status);
select kasuwa_enable_tenant_rls('ab_test');

create table ab_test_variant (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  test_id uuid not null references ab_test(id) on delete cascade,
  label text not null,
  name text not null default '',
  body text not null default '',
  template_name text,
  template_language text not null default 'en',
  unique (test_id, label)
);
select kasuwa_enable_tenant_rls('ab_test_variant');

create table ab_test_delivery (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  test_id uuid not null references ab_test(id) on delete cascade,
  variant_id uuid references ab_test_variant(id) on delete set null,
  person_id uuid references person(id) on delete set null,
  phone text not null,
  -- 'test' recipients are messaged at once; 'rest' are held until the winner is sent.
  phase text not null default 'test' check (phase in ('test', 'rest')),
  held boolean not null default false,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  reason text,
  not_before timestamptz,
  provider_message_id text,
  sent_at timestamptz,
  unique (test_id, phone)
);
create index ab_test_delivery_queue_idx on ab_test_delivery (test_id, status, held);
select kasuwa_enable_tenant_rls('ab_test_delivery');

-- Money spent that Kasuwa does not meter itself (event venues, ads, print...). Message costs come from send counts and rates.
create table marketing_cost (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  ref_type text not null check (ref_type in ('event', 'form', 'journey', 'broadcast', 'campaign', 'other')),
  ref_id uuid,
  label text not null,
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null,
  incurred_on date not null default current_date,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index marketing_cost_ref_idx on marketing_cost (tenant_id, ref_type, ref_id);
select kasuwa_enable_tenant_rls('marketing_cost');
