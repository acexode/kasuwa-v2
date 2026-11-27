-- W4-7: give existing tenants' Admin role the new revenue flags (new tenants get every flag at provisioning).
do $$
declare
  t record;
begin
  for t in select id from tenant loop
    perform set_config('app.tenant_id', t.id::text, true);
    insert into role_permission_flag (tenant_id, role_id, flag)
      select r.tenant_id, r.id, f.flag
      from role r cross join (values ('REVENUE_ADMIN'), ('FORECAST_ADJUST')) as f(flag)
      where r.label = 'Admin' and r.tenant_id = t.id
      on conflict do nothing;
  end loop;
end
$$;
