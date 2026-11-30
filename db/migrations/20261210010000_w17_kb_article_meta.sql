-- W17: authoring extras for a knowledge article that do not belong on the records row.
-- search_terms feed search; sources are the tickets and searches an AI draft was written from;
-- facts_checked is the writer's tick on the review checklist; reviewer_id is picked before submit.
create table kb_article_meta (
  article_id uuid primary key references knowledge_article(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  search_terms text[] not null default '{}',
  facts_checked boolean not null default false,
  reviewer_id uuid references tenant_member(id) on delete set null,
  -- { tickets: [{ id, number, subject }], searches: [{ query, searches }] }
  sources jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create index kb_article_meta_tenant_idx on kb_article_meta (tenant_id);
select kasuwa_enable_tenant_rls('kb_article_meta');
