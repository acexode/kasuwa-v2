-- W12-B: who follows which record. Followers are notified of activity on it (any object).
create table record_follow (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  object text not null,
  record_id uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, member_id, object, record_id)
);
create index record_follow_record_idx on record_follow (tenant_id, object, record_id);
create index record_follow_member_idx on record_follow (tenant_id, member_id, created_at desc);
select kasuwa_enable_tenant_rls('record_follow');
