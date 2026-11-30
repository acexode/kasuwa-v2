-- S4: page layouts, navigation menu, command menu items.

create table page_layout (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  type text not null check (type in ('RECORD_PAGE', 'RECORD_INDEX', 'DASHBOARD', 'STANDALONE')),
  object_id uuid references object_metadata(id) on delete cascade,
  record_type_id text,
  role_ids uuid[] not null default '{}',
  programme_ids uuid[] not null default '{}',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index page_layout_lookup_idx on page_layout (tenant_id, type, object_id);
select kasuwa_enable_tenant_rls('page_layout');

create table page_layout_tab (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  layout_id uuid not null references page_layout(id) on delete cascade,
  title text not null,
  icon text,
  layout_mode text not null default 'vertical' check (layout_mode in ('grid', 'vertical')),
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index page_layout_tab_layout_idx on page_layout_tab (layout_id, position);
select kasuwa_enable_tenant_rls('page_layout_tab');

create table page_layout_widget (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  tab_id uuid not null references page_layout_tab(id) on delete cascade,
  type text not null check (type in ('FIELDS','FIELD','RICH_TEXT','TIMELINE','TASKS','NOTES','FILES','EMAILS','CALENDAR','RELATED_TABLE','CHART','IFRAME','WORKFLOW_RUNS','CUSTOM')),
  title text not null default '',
  config jsonb not null default '{}',
  -- grid position: { x, y, w, h }
  grid jsonb not null default '{"x":0,"y":0,"w":12,"h":6}',
  position double precision not null default 0,
  -- evaluated against the record, see layouts/conditional-display.ts
  conditional_display jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index page_layout_widget_tab_idx on page_layout_widget (tab_id, position);
select kasuwa_enable_tenant_rls('page_layout_widget');

-- Tenant-level items have member_id null; per-member items (favourites, personal folders) carry the member.
create table navigation_menu_item (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid references tenant_member(id) on delete cascade,
  parent_id uuid references navigation_menu_item(id) on delete cascade,
  type text not null check (type in ('VIEW','OBJECT','RECORD','DASHBOARD','LINK','FOLDER','SECTION')),
  label text not null default '',
  icon text,
  target jsonb not null default '{}',
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index navigation_menu_item_idx on navigation_menu_item (tenant_id, member_id, position);
select kasuwa_enable_tenant_rls('navigation_menu_item');

create table command_menu_item (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  label text not null,
  icon text,
  action_type text not null check (action_type in ('RUN_WORKFLOW','OPEN_LINK','CREATE_RECORD')),
  action_config jsonb not null default '{}',
  availability text not null default 'GLOBAL' check (availability in ('GLOBAL','OBJECT','SINGLE_RECORD','SELECTION')),
  object_id uuid references object_metadata(id) on delete cascade,
  conditional_availability jsonb,
  position double precision not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index command_menu_item_idx on command_menu_item (tenant_id, availability, object_id);
select kasuwa_enable_tenant_rls('command_menu_item');
