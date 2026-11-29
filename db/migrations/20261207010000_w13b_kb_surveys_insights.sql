-- W13-B: knowledge base insights (searches, daily views, tickets linked to articles) and AI-grouped survey comments.

-- One row per knowledge search. Zero results = a gap the help centre does not answer yet.
create table kb_search_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  query text not null,
  query_key text not null,
  source text not null check (source in ('portal', 'agent', 'bot')),
  result_count integer not null default 0,
  answered boolean,
  created_at timestamptz not null default now()
);
create index kb_search_log_recent_idx on kb_search_log (tenant_id, created_at desc);
select kasuwa_enable_tenant_rls('kb_search_log');

-- Public reads per article per day, so "views in the last 30 days" is a sum, not a lifetime counter.
create table kb_article_view_day (
  tenant_id uuid not null references tenant(id) on delete cascade,
  article_id uuid not null references knowledge_article(id) on delete cascade,
  day date not null,
  views integer not null default 0,
  primary key (article_id, day)
);
create index kb_article_view_day_tenant_idx on kb_article_view_day (tenant_id, day);
select kasuwa_enable_tenant_rls('kb_article_view_day');

-- An agent linked this article to the ticket (it answered it).
create table ticket_article_link (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  ticket_id uuid not null references ticket(id) on delete cascade,
  article_id uuid not null references knowledge_article(id) on delete cascade,
  linked_by uuid,
  created_at timestamptz not null default now(),
  unique (ticket_id, article_id)
);
create index ticket_article_link_article_idx on ticket_article_link (tenant_id, article_id);
select kasuwa_enable_tenant_rls('ticket_article_link');

-- The latest AI grouping of a survey's comments. `themes` is [{ name, summary, responseIds }].
create table survey_theme_run (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  survey_id uuid not null references survey(id) on delete cascade,
  days integer not null,
  comment_count integer not null,
  provider text,
  themes jsonb not null default '[]',
  generated_at timestamptz not null default now()
);
create index survey_theme_run_survey_idx on survey_theme_run (tenant_id, survey_id, generated_at desc);
select kasuwa_enable_tenant_rls('survey_theme_run');
