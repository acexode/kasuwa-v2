-- "Locale chosen" marker: the workspace default language applies to members who never picked a language themselves.
alter table "user" add column if not exists locale_chosen boolean not null default false;
-- Anyone already on a non-English language got there by choosing it (or by signing up into a workspace that set it), so keep it.
update "user" set locale_chosen = true where locale <> 'en';
