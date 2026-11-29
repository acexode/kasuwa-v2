-- Autosaves by one author coalesce into the current draft version while its editing session is open.
alter table kb_article_version
  add column editing boolean not null default false,
  add column touched_at timestamptz not null default now();
update kb_article_version set touched_at = created_at;
