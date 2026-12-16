-- Email authoring: one campaign flow for lists, segments and event audiences, the designer's document, templates, saved blocks.

alter table message_campaign
  add column if not exists segment_id uuid references segment(id) on delete set null,
  add column if not exists event_audience jsonb,
  add column if not exists preheader text,
  add column if not exists plain_text text,
  add column if not exists design jsonb,
  add column if not exists utm jsonb,
  add column if not exists parent_campaign_id uuid references message_campaign(id) on delete set null,
  add column if not exists resend_kind text check (resend_kind in ('non_openers')),
  add column if not exists created_by uuid;
create index if not exists message_campaign_segment_idx on message_campaign (segment_id) where segment_id is not null;
create index if not exists message_campaign_parent_idx on message_campaign (parent_campaign_id) where parent_campaign_id is not null;

-- Email A/B can test more than the subject; variants may override the preheader and the sender name.
alter table campaign_variant
  add column if not exists preheader text,
  add column if not exists from_name text;
alter table campaign_ab_test
  add column if not exists variable text not null default 'subject' check (variable in ('subject', 'preheader', 'from_name', 'content'));

create table email_design_template (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  description text,
  category text not null default 'custom',
  subject text not null default '',
  preheader text not null default '',
  design jsonb,
  body_html text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('email_design_template');

create table email_saved_block (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  block jsonb not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('email_saved_block');
