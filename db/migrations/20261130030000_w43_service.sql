-- W4-3 customer service: business hours, tickets, queues, SLAs, entitlements, macros, knowledge base, surveys.
-- Standard-object tables (ticket, ticket_queue, knowledge_article, survey_response) carry the base columns the records engine expects.

-- ---------------------------------------------------------------------------------------------------------------
-- Business hours
-- ---------------------------------------------------------------------------------------------------------------
create table holiday_set (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  country text,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('holiday_set');

create table holiday (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  holiday_set_id uuid not null references holiday_set(id) on delete cascade,
  name text not null,
  on_date date not null,
  -- null = closed all day; otherwise minutes after local midnight at which the day closes early
  closes_at_min integer check (closes_at_min is null or (closes_at_min between 0 and 1440)),
  created_at timestamptz not null default now(),
  unique (holiday_set_id, on_date, name)
);
create index holiday_set_date_idx on holiday (holiday_set_id, on_date);
select kasuwa_enable_tenant_rls('holiday');

create table business_calendar (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  time_zone text not null default 'Africa/Lagos',
  -- { mon: [["09:00","17:00"]], ... }
  weekly jsonb not null default '{}',
  holiday_set_id uuid references holiday_set(id) on delete set null,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index business_calendar_default_idx on business_calendar (tenant_id) where is_default;
select kasuwa_enable_tenant_rls('business_calendar');

-- ---------------------------------------------------------------------------------------------------------------
-- Queues (standard object `ticketQueue`) and membership
-- ---------------------------------------------------------------------------------------------------------------
create table ticket_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  position double precision not null default 0,
  created_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  updated_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  custom jsonb not null default '{}',
  name text not null default '',
  description text,
  assignment_mode text not null default 'round_robin',
  required_skills jsonb not null default '[]',
  is_default boolean not null default false,
  business_calendar_id uuid references business_calendar(id) on delete set null
);
select kasuwa_enable_tenant_rls('ticket_queue', true);

create table ticket_queue_member (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  queue_id uuid not null references ticket_queue(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  skills jsonb not null default '[]',
  is_active boolean not null default true,
  last_assigned_at timestamptz,
  created_at timestamptz not null default now(),
  unique (queue_id, member_id)
);
create index ticket_queue_member_member_idx on ticket_queue_member (member_id);
select kasuwa_enable_tenant_rls('ticket_queue_member', true);

-- Routing: first matching rule (by position) picks the queue. Criteria use the shared filter DSL over the ticket record.
create table ticket_routing_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  criteria jsonb not null default '{}',
  queue_id uuid not null references ticket_queue(id) on delete cascade,
  position integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('ticket_routing_rule');

-- ---------------------------------------------------------------------------------------------------------------
-- Tickets (standard object `ticket`)
-- ---------------------------------------------------------------------------------------------------------------
create table ticket_counter (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  last_number integer not null default 0
);
select kasuwa_enable_tenant_rls('ticket_counter');

create table ticket (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  position double precision not null default 0,
  created_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  updated_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  custom jsonb not null default '{}',
  number integer,
  subject text not null default '',
  description text,
  status text not null default 'new',
  priority text not null default 'normal',
  ticket_type text not null default 'question',
  channel text not null default 'web',
  requester_email text,
  contact_id uuid references person(id) on delete set null,
  account_id uuid references company(id) on delete set null,
  assignee_id uuid references tenant_member(id) on delete set null,
  queue_id uuid references ticket_queue(id) on delete set null,
  parent_ticket_id uuid references ticket(id) on delete set null,
  merged_into_id uuid references ticket(id) on delete set null,
  sla_policy_id uuid,
  first_response_due_at timestamptz,
  resolution_due_at timestamptz,
  first_response_at timestamptz,
  solved_at timestamptz,
  closed_at timestamptz,
  sla_breached boolean not null default false,
  csat_score integer,
  -- set once the intake pipeline (routing, assignment, SLA start) has run, so it never runs twice
  intake_done boolean not null default false
);
create index ticket_status_idx on ticket (tenant_id, status) where deleted_at is null;
create index ticket_assignee_idx on ticket (tenant_id, assignee_id) where deleted_at is null;
create index ticket_contact_idx on ticket (tenant_id, contact_id) where deleted_at is null;
create index ticket_account_idx on ticket (tenant_id, account_id) where deleted_at is null;
create unique index ticket_number_idx on ticket (tenant_id, number);
select kasuwa_enable_tenant_rls('ticket', true);

-- Per-tenant sequential number. Runs in the inserting transaction, so numbers are gap-free for committed tickets.
create function w43_ticket_number() returns trigger language plpgsql as
$$
begin
  insert into ticket_counter (tenant_id, last_number) values (new.tenant_id, 1)
    on conflict (tenant_id) do update set last_number = ticket_counter.last_number + 1
    returning last_number into new.number;
  return new;
end
$$;
create trigger w43_ticket_number_trg before insert on ticket for each row execute function w43_ticket_number();

create table ticket_message (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  ticket_id uuid not null references ticket(id) on delete cascade,
  kind text not null check (kind in ('public', 'internal', 'system')),
  direction text not null check (direction in ('inbound', 'outbound', 'internal')),
  author_member_id uuid references tenant_member(id) on delete set null,
  author_person_id uuid references person(id) on delete set null,
  author_name text,
  body_text text not null default '',
  body_html text,
  channel text not null default 'web',
  email_message_id uuid,
  delivery text not null default 'none' check (delivery in ('none', 'sent', 'failed', 'not_configured')),
  delivery_error text,
  created_at timestamptz not null default now()
);
create index ticket_message_ticket_idx on ticket_message (ticket_id, created_at);
select kasuwa_enable_tenant_rls('ticket_message', true);

-- ---------------------------------------------------------------------------------------------------------------
-- SLA
-- ---------------------------------------------------------------------------------------------------------------
create table sla_policy (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  description text,
  -- shared filter DSL evaluated against the ticket record
  criteria jsonb not null default '{}',
  -- [{ kind: 'first_response'|'next_response'|'resolution', minutes: 60, byPriority?: { urgent: 15 }, warnPct?: 80 }]
  milestones jsonb not null default '[]',
  business_calendar_id uuid references business_calendar(id) on delete set null,
  pause_statuses jsonb not null default '["pending","on_hold"]',
  position integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('sla_policy', true);

create table ticket_sla (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  ticket_id uuid not null references ticket(id) on delete cascade,
  policy_id uuid references sla_policy(id) on delete set null,
  kind text not null check (kind in ('first_response', 'next_response', 'resolution')),
  status text not null default 'running' check (status in ('running', 'paused', 'met', 'breached', 'cancelled')),
  target_minutes integer not null,
  started_at timestamptz not null default now(),
  due_at timestamptz not null,
  warn_at timestamptz,
  paused_at timestamptz,
  warned_at timestamptz,
  breached_at timestamptz,
  met_at timestamptz,
  calendar_id uuid
);
create index ticket_sla_ticket_idx on ticket_sla (ticket_id);
create index ticket_sla_due_idx on ticket_sla (due_at) where status = 'running';
select kasuwa_enable_tenant_rls('ticket_sla', true);

create table escalation_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  on_event text not null check (on_event in ('warning', 'breach')),
  milestone text check (milestone in ('first_response', 'next_response', 'resolution')),
  criteria jsonb not null default '{}',
  -- [{ type: 'reassign', queueId?|memberId? } | { type: 'notify', memberIds?: [], assignee?: true } | { type: 'raise_priority' }]
  actions jsonb not null default '[]',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('escalation_rule');

create table entitlement (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  company_id uuid not null references company(id) on delete cascade,
  plan_name text not null,
  kind text not null check (kind in ('cases', 'hours', 'unlimited')),
  total numeric(12, 2),
  used numeric(12, 2) not null default 0,
  starts_on date,
  ends_on date,
  sla_policy_id uuid references sla_policy(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index entitlement_company_idx on entitlement (tenant_id, company_id);
select kasuwa_enable_tenant_rls('entitlement');

create table service_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  -- connected account used for ticket reply email; null falls back to the platform mailer
  email_account_id uuid,
  -- message channels whose incoming email creates tickets
  inbound_channel_ids jsonb not null default '[]',
  default_queue_id uuid,
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('service_settings');

-- ---------------------------------------------------------------------------------------------------------------
-- Macros
-- ---------------------------------------------------------------------------------------------------------------
create table macro (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  description text,
  -- ticket field changes, e.g. { "status": "pending", "priority": "high" }
  changes jsonb not null default '{}',
  reply_template text,
  reply_kind text not null default 'public' check (reply_kind in ('public', 'internal')),
  is_active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('macro', true);

-- ---------------------------------------------------------------------------------------------------------------
-- Knowledge base
-- ---------------------------------------------------------------------------------------------------------------
create table kb_category (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  parent_id uuid references kb_category(id) on delete set null,
  name text not null,
  slug text not null,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, slug)
);
select kasuwa_enable_tenant_rls('kb_category');

create table knowledge_article (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  position double precision not null default 0,
  created_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  updated_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  custom jsonb not null default '{}',
  title text not null default '',
  slug text,
  summary text,
  body text not null default '',
  category_id uuid references kb_category(id) on delete set null,
  locale text not null default 'en',
  translation_group_id uuid,
  visibility text not null default 'internal',
  status text not null default 'draft',
  version integer not null default 1,
  reviewer_id uuid references tenant_member(id) on delete set null,
  review_note text,
  published_at timestamptz,
  view_count integer not null default 0,
  helpful_yes integer not null default 0,
  helpful_no integer not null default 0,
  tsv tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(summary, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(body, '')), 'C')
  ) stored
);
create index knowledge_article_tsv_idx on knowledge_article using gin (tsv);
create index knowledge_article_status_idx on knowledge_article (tenant_id, status, visibility) where deleted_at is null;
create unique index knowledge_article_slug_idx on knowledge_article (tenant_id, locale, slug) where deleted_at is null and slug is not null;
select kasuwa_enable_tenant_rls('knowledge_article', true);

create table kb_article_version (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  article_id uuid not null references knowledge_article(id) on delete cascade,
  version integer not null,
  title text not null,
  summary text,
  body text not null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (article_id, version)
);
select kasuwa_enable_tenant_rls('kb_article_version', true);

-- Hash-embedding vectors (see knowledge/embedding.ts). 256 dimensions, cosine distance.
create table kb_article_embedding (
  article_id uuid primary key references knowledge_article(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  model text not null,
  embedding vector(256) not null,
  updated_at timestamptz not null default now()
);
create index kb_article_embedding_idx on kb_article_embedding using hnsw (embedding vector_cosine_ops);
select kasuwa_enable_tenant_rls('kb_article_embedding', true);

-- ---------------------------------------------------------------------------------------------------------------
-- Surveys
-- ---------------------------------------------------------------------------------------------------------------
create table survey (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  name text not null,
  kind text not null check (kind in ('csat', 'nps')),
  channel text not null default 'email' check (channel in ('email', 'whatsapp', 'sms')),
  question text not null,
  thank_you text not null default 'Thank you for your feedback.',
  send_on_solve boolean not null default true,
  expires_days integer not null default 14,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('survey', true);

create table survey_invite (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  survey_id uuid not null references survey(id) on delete cascade,
  ticket_id uuid not null references ticket(id) on delete cascade,
  person_id uuid references person(id) on delete set null,
  channel text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'responded', 'expired')),
  error text,
  sent_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (survey_id, ticket_id)
);
select kasuwa_enable_tenant_rls('survey_invite', true);

create table survey_response (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  programme_id uuid references programme(id),
  position double precision not null default 0,
  created_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  updated_by jsonb not null default '{"source":"SYSTEM","name":"System"}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  custom jsonb not null default '{}',
  survey_id uuid,
  invite_id uuid,
  ticket_id uuid references ticket(id) on delete set null,
  person_id uuid references person(id) on delete set null,
  kind text,
  channel text,
  score integer,
  comment text
);
create index survey_response_survey_idx on survey_response (tenant_id, survey_id);
select kasuwa_enable_tenant_rls('survey_response', true);
