-- W6-C: verified email change. "user" is global, so this table has no tenant RLS; every access
-- is scoped by the signed-in user's id (request) or by the single-use token hash (confirm).
create table email_change_request (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references "user"(id) on delete cascade,
  old_email text not null,
  new_email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  cancelled_at timestamptz,
  requested_ip text,
  created_at timestamptz not null default now()
);
create index email_change_request_user_idx on email_change_request (user_id, created_at desc);
