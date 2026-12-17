-- Change counter for object/field metadata, one row per tenant. Lets every process cache the parsed definitions and
-- re-read them only after an edit; row triggers cover every writer, including raw SQL.
create table metadata_epoch (
  tenant_id uuid primary key, -- no FK: deleting a tenant cascades into the metadata tables and fires the trigger
  epoch bigint not null default 1
);
select kasuwa_enable_tenant_rls('metadata_epoch');

-- The bump runs as the table owner so that writers without a tenant setting (migrations, seeds) still count.
create policy owner_all on metadata_epoch for all to kasuwa_owner using (true) with check (true);

create function kasuwa_bump_metadata_epoch() returns trigger language plpgsql security definer set search_path = public as
$$
declare
  t uuid := coalesce(new.tenant_id, old.tenant_id);
begin
  insert into metadata_epoch (tenant_id) values (t)
  on conflict (tenant_id) do update set epoch = metadata_epoch.epoch + 1;
  return null;
end
$$;

create trigger object_metadata_epoch after insert or update or delete on object_metadata
  for each row execute function kasuwa_bump_metadata_epoch();
create trigger field_metadata_epoch after insert or update or delete on field_metadata
  for each row execute function kasuwa_bump_metadata_epoch();
