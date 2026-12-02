-- SMS sign-in method: the phone must be proven with a code before it counts as a second factor.
alter table "user" add column if not exists phone_verified_at timestamptz;
alter table "user" add column if not exists sms_2fa_enabled boolean not null default false;
