-- W5-C: per-user profile and experience preferences. "user" is a global table (no tenant RLS);
-- every read and write goes through the signed-in user's own id.
alter table "user"
  add column if not exists given_names text,
  add column if not exists family_name text,
  add column if not exists avatar_url text,
  add column if not exists preferences jsonb not null default '{}';

-- Avatars are small inline data URLs so they survive across workspaces; cap the size at the database too.
alter table "user" drop constraint if exists user_avatar_url_size;
alter table "user" add constraint user_avatar_url_size check (avatar_url is null or length(avatar_url) <= 140000);
