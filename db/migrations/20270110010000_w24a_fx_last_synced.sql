-- When exchange rates were last pulled from the provider (the Currency screen shows it).
alter table fx_setting add column last_synced_at timestamptz;
