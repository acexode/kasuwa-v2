-- S8: outbound record-event subscriptions (Zapier REST hooks and manifest webhooks).
create table app_hook_subscription (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  -- Set for hooks declared by an app manifest; null for Zapier and other API-created hooks.
  installation_id uuid references app_installation(id) on delete cascade,
  source text not null default 'api' check (source in ('api', 'zapier', 'manifest')),
  target_url text not null,
  -- 'record.created' | 'record.updated' | 'record.deleted' | 'record.*'
  event text not null,
  object text,
  secret text not null,
  created_by uuid,
  failure_count integer not null default 0,
  last_delivery_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index app_hook_subscription_lookup_idx on app_hook_subscription (tenant_id, event, object);
select kasuwa_enable_tenant_rls('app_hook_subscription');
