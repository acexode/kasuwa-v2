-- Wave 4 backfill for tenants created before wave 4. New tenants already get all of this at provisioning.
-- Runs per tenant with app.tenant_id set: object_metadata and role tables use FORCE RLS, so a bare UPDATE from
-- the migrator touches no rows (that is why the relabel in 20261130010000_w41_sales_core.sql was a no-op).
do $$
declare
  t record;
begin
  for t in select id from tenant loop
    perform set_config('app.tenant_id', t.id::text, true);

    -- Admin role gets every flag added in wave 4 (W4-7 backfilled its own two already; on conflict skips them).
    insert into role_permission_flag (tenant_id, role_id, flag)
      select r.tenant_id, r.id, f.flag
      from role r
      cross join (values
        ('TELEPHONY_ADMIN'), ('QA_MANAGE'), ('SALES_ADMIN'), ('ESIGN_SEND'), ('SANDBOX_MANAGE'),
        ('COMPLIANCE_ADMIN'), ('DSAR_MANAGE'), ('LEGAL_HOLD_MANAGE'), ('PORTALS_MANAGE'), ('PARTNERS_MANAGE'),
        ('COMMUNITY_MODERATE'), ('CHATOPS_MANAGE'), ('SERVICE_ADMIN'), ('KB_PUBLISH'), ('MARKETING_MANAGE'),
        ('MARKETING_SEND'), ('CHANNELS_MANAGE'), ('ROUTING_MANAGE'), ('CHATBOTS_MANAGE'), ('COMMERCE_ADMIN')
      ) as f(flag)
      where r.label = 'Admin' and r.tenant_id = t.id
      on conflict do nothing;

    -- W4-1 relabel (API names unchanged). Only rows still carrying the original default labels are touched,
    -- so a tenant's own renames are kept.
    update object_metadata set label_singular = 'Contact', label_plural = 'Contacts'
      where tenant_id = t.id and api_name = 'person' and is_system and label_singular = 'Person';
    update object_metadata set label_singular = 'Account', label_plural = 'Accounts'
      where tenant_id = t.id and api_name = 'company' and is_system and label_singular = 'Company';
  end loop;
end
$$;
