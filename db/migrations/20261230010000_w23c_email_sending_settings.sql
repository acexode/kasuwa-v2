-- W23-C: workspace email sending settings (default sender, reply-to, open/click tracking), used by every email send path.
create table email_sending_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  default_from_name text check (default_from_name is null or length(default_from_name) <= 120),
  default_from_email text check (default_from_email is null or length(default_from_email) <= 254),
  reply_to text check (reply_to is null or length(reply_to) <= 254),
  track_opens boolean not null default true,
  track_clicks boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('email_sending_settings');
