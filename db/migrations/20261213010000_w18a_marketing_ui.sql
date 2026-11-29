-- W18-A: marketing screens. Per-channel reach of a segment (stored when it is materialised) and the composer's schedule options.
alter table segment add column if not exists reach jsonb not null default '{}';

-- How a broadcast is sent: { mode: 'now' | 'at', holdQuietHours: bool, perMinute: int }.
alter table broadcast add column if not exists schedule jsonb not null default '{"mode":"now","holdQuietHours":true,"perMinute":100}';
-- Header image or other template variables chosen in the composer.
alter table broadcast add column if not exists variables jsonb not null default '{}';
alter table broadcast add column if not exists updated_at timestamptz not null default now();
