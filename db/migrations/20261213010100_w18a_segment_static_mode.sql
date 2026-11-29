-- W18-A: a segment can be static (a fixed list, e.g. an import) as well as live or scheduled.
-- Runs per tenant with app.tenant_id set, because object_metadata and field_metadata use FORCE RLS.
do $$
declare
  t record;
begin
  for t in select id from tenant loop
    perform set_config('app.tenant_id', t.id::text, true);
    update field_metadata f
       set options = f.options || jsonb_build_array(jsonb_build_object('value', 'static', 'label', 'Static', 'color', 'gray', 'position', jsonb_array_length(f.options)))
      from object_metadata o
     where f.tenant_id = t.id and f.object_id = o.id and o.api_name = 'segment' and f.api_name = 'mode' and jsonb_typeof(f.options) = 'array'
       and not exists (select 1 from jsonb_array_elements(f.options) x where x->>'value' = 'static');
  end loop;
end
$$;
