-- "Name pronunciation" becomes a standard contact field, so agents can see how to say a caller's name.
-- The tenant loop sets app.tenant_id because the metadata tables use FORCE RLS.
alter table person add column name_pronunciation text;

do $$
declare
  t record;
  obj uuid;
  pos integer;
begin
  for t in select id from tenant loop
    perform set_config('app.tenant_id', t.id::text, true);
    select id into obj from object_metadata where tenant_id = t.id and api_name = 'person';
    if obj is not null then
      select coalesce(max(position), 0) into pos from field_metadata where object_id = obj;
      -- Same uuid-v5 value MetadataService derives from the field name.
      insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, description, type, is_system, is_nullable, position)
      values (t.id, obj, '6ba138c4-2988-54ce-9be1-2212cb4912f5', 'namePronunciation', 'Name pronunciation',
        'How to say the name, shown to agents on calls.', 'TEXT', false, true, pos + 1)
      on conflict do nothing;
    end if;
  end loop;
end
$$;
