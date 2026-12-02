-- W23-C: a short-lived "Continue with Facebook" sign-in. The token stays encrypted here and never reaches the browser;
-- the person picks which WhatsApp number / Page / Instagram account to connect from `assets`.
create table channel_oauth_session (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid,
  kind text not null check (kind in ('WHATSAPP', 'MESSENGER', 'INSTAGRAM')),
  tokens_enc text not null,
  assets jsonb not null default '[]',
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index channel_oauth_session_expiry_idx on channel_oauth_session (expires_at);
select kasuwa_enable_tenant_rls('channel_oauth_session');
