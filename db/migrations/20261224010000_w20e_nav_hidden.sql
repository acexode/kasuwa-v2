-- W20-E: per-role hidden items in the workspace navigation. role_id null hides the item for everyone.
create table navigation_item_hidden (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  item_id uuid not null references navigation_menu_item(id) on delete cascade,
  role_id uuid references role(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index navigation_item_hidden_uq on navigation_item_hidden (item_id, coalesce(role_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index navigation_item_hidden_tenant_idx on navigation_item_hidden (tenant_id);
select kasuwa_enable_tenant_rls('navigation_item_hidden');
