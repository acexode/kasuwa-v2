-- When the person agreed to the terms of service and privacy policy at sign-up.
alter table "user" add column if not exists terms_accepted_at timestamptz;
