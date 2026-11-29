-- W12-C: VIP, preferred language and address become standard contact fields (VIP was a tag, language a guess from the latest conversation).
-- The tenant loop sets app.tenant_id (and tenant-wide programme access) because the metadata tables, tag and person use FORCE RLS.
alter table person
  add column vip boolean not null default false,
  add column preferred_language text,
  add column address jsonb;

do $$
declare
  t record;
  obj uuid;
  pos integer;
  vip_tags uuid[];
begin
  for t in select id from tenant loop
    perform set_config('app.tenant_id', t.id::text, true);
    -- person, company, lead and tag are programme-scoped: without this the updates below would see no rows.
    perform set_config('app.programme_ids', '*', true);
    select id into obj from object_metadata where tenant_id = t.id and api_name = 'person';

    if obj is not null then
      select coalesce(max(position), 0) into pos from field_metadata where object_id = obj;
      -- Universal ids are the same uuid-v5 values MetadataService derives from the field names.
      insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type, is_system, is_nullable, default_value, options, position)
      values (t.id, obj, 'f3636a57-5f3c-5384-9a1f-1cb557928851', 'vip', 'VIP', 'BOOLEAN', false, false, 'false'::jsonb, null, pos + 1)
      on conflict do nothing;
      insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type, is_system, is_nullable, default_value, options, position)
      values (t.id, obj, 'c2a32881-e481-5792-b8bc-3514c6166614', 'preferredLanguage', 'Preferred language', 'SELECT', false, true, null,
        '[{"value":"en","label":"English","color":"blue","position":0},{"value":"fr","label":"French","color":"purple","position":1},{"value":"pcm","label":"Nigerian Pidgin","color":"green","position":2},{"value":"yo","label":"Yoruba","color":"orange","position":3},{"value":"ha","label":"Hausa","color":"yellow","position":4},{"value":"ig","label":"Igbo","color":"red","position":5},{"value":"ar","label":"Arabic","color":"gray","position":6},{"value":"pt","label":"Portuguese","color":"pink","position":7},{"value":"es","label":"Spanish","color":"turquoise","position":8},{"value":"sw","label":"Swahili","color":"sky","position":9}]'::jsonb,
        pos + 2)
      on conflict do nothing;
      insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type, is_system, is_nullable, position)
      values (t.id, obj, '1ec89e14-723e-5e26-b636-98dc98ae920d', 'address', 'Address', 'ADDRESS', false, true, pos + 3)
      on conflict do nothing;
    end if;

    -- VIP tags move to the field: contacts carrying a tag named VIP get vip = true and lose the tag link.
    select coalesce(array_agg(id), '{}') into vip_tags from tag where tenant_id = t.id and lower(btrim(name)) = 'vip' and deleted_at is null;
    if array_length(vip_tags, 1) > 0 then
      update person p set vip = true
        where p.tenant_id = t.id and p.deleted_at is null and jsonb_typeof(p.tag_ids) = 'array'
          and exists (select 1 from jsonb_array_elements_text(p.tag_ids) x where x::uuid = any (vip_tags));
      update person p set tag_ids = coalesce((
          select jsonb_agg(x) from jsonb_array_elements_text(p.tag_ids) x where not (x::uuid = any (vip_tags))), '[]'::jsonb)
        where p.tenant_id = t.id and jsonb_typeof(p.tag_ids) = 'array'
          and exists (select 1 from jsonb_array_elements_text(p.tag_ids) x where x::uuid = any (vip_tags));
      -- Keep the tag itself when another object (company, lead) still carries it.
      update tag set deleted_at = now() where tenant_id = t.id and id = any (vip_tags)
        and not exists (select 1 from company c where c.tenant_id = t.id and jsonb_typeof(c.tag_ids) = 'array' and c.tag_ids ? tag.id::text)
        and not exists (select 1 from lead l where l.tenant_id = t.id and jsonb_typeof(l.tag_ids) = 'array' and l.tag_ids ? tag.id::text);
    end if;
  end loop;
end
$$;

-- "Not now" on a next best action, remembered per member and contact. The key names the situation (rule plus the record behind it),
-- so a new overdue invoice or a new promise brings the card back.
create table next_action_dismissal (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  member_id uuid not null references tenant_member(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  key text not null check (length(key) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (tenant_id, member_id, person_id, key)
);
create index next_action_dismissal_lookup_idx on next_action_dismissal (tenant_id, member_id, person_id);
select kasuwa_enable_tenant_rls('next_action_dismissal');
