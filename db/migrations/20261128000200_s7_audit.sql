-- S7: append-only, hash-chained audit log, partitioned by month.
create table audit_event (
  id uuid not null default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  seq bigint not null,
  category text not null,
  type text not null,
  actor jsonb not null,
  object text,
  record_id uuid,
  ip text,
  payload jsonb not null default '{}',
  prev_hash text not null,
  hash text not null,
  created_at timestamptz not null,
  primary key (id, created_at)
) partition by range (created_at);
create unique index audit_event_seq_idx on audit_event (tenant_id, seq, created_at);
create index audit_event_tenant_time_idx on audit_event (tenant_id, created_at desc);
create index audit_event_type_idx on audit_event (tenant_id, type, created_at desc);
select kasuwa_enable_tenant_rls('audit_event');

create table audit_event_default partition of audit_event default;

create function kasuwa_audit_ensure_partition(d date) returns void language plpgsql as
$$
declare
  start_d date := date_trunc('month', d)::date;
  end_d date := (date_trunc('month', d) + interval '1 month')::date;
  pname text := format('audit_event_%s', to_char(start_d, 'YYYYMM'));
begin
  if to_regclass(pname) is null then
    execute format('create table %I partition of audit_event for values from (%L) to (%L)', pname, start_d, end_d);
  end if;
exception when others then
  -- rows already in the default partition for that month, or a concurrent create: keep using default.
  null;
end
$$;

-- Immutable for the runtime role; the owner (retention cleanup) may delete expired rows.
create function kasuwa_audit_immutable() returns trigger language plpgsql as
$$
begin
  if current_user = 'kasuwa_owner' and tg_op = 'DELETE' then return old; end if;
  raise exception 'audit_event is append-only';
end
$$;
create trigger audit_event_no_change before update or delete on audit_event
  for each row execute function kasuwa_audit_immutable();

select kasuwa_audit_ensure_partition(current_date);
select kasuwa_audit_ensure_partition((current_date + interval '1 month')::date);

create table audit_settings (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  retention_days integer not null default 365 check (retention_days between 1 and 1095),
  updated_at timestamptz not null default now()
);
select kasuwa_enable_tenant_rls('audit_settings');

-- Cleanup runs as owner, across tenants.
create function kasuwa_audit_cleanup() returns bigint language plpgsql as
$$
declare n bigint;
begin
  with d as (
    delete from audit_event e
    using (select t.id as tid, coalesce(s.retention_days, 365) as days from tenant t left join audit_settings s on s.tenant_id = t.id) r
    where e.tenant_id = r.tid and e.created_at < now() - make_interval(days => r.days)
    returning 1)
  select count(*) into n from d;
  return n;
end
$$;
