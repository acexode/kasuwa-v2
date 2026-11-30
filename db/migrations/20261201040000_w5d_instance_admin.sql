-- Instance administrators (operators of the whole deployment). Not a tenant permission flag: a tenant Admin must never
-- gain cross-tenant visibility. Granted by SQL or the INSTANCE_ADMIN_EMAILS environment variable.
alter table "user" add column if not exists is_instance_admin boolean not null default false;
