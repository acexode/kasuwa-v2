-- W19-B: the workspace's default email sender for marketing.
alter table marketing_settings add column default_from_name text;
alter table marketing_settings add column default_from_email text;
