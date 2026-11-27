-- W4-8: mentions are forwarded to chat by scanning new notifications; the watermark is per install.
alter table chatops_install add column last_forwarded_at timestamptz not null default now();
