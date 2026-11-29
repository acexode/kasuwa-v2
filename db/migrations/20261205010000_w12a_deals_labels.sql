-- W12-A: the product calls opportunities "Deals". API names, tables and permission keys are unchanged; only labels move,
-- and only where a tenant still carries the original default label (an admin's own rename is kept).
-- Runs per tenant with app.tenant_id set, because object_metadata and field_metadata use FORCE RLS.
do $$
declare
  t record;
begin
  for t in select id from tenant loop
    perform set_config('app.tenant_id', t.id::text, true);

    update object_metadata set label_singular = 'Deal', label_plural = 'Deals'
      where tenant_id = t.id and api_name = 'opportunity' and label_singular = 'Opportunity' and label_plural = 'Opportunities';
    update object_metadata set label_singular = 'Deal product', label_plural = 'Deal products'
      where tenant_id = t.id and api_name = 'opportunityProduct' and label_singular = 'Opportunity product' and label_plural = 'Opportunity products';
    update object_metadata set label_singular = 'Deal competitor', label_plural = 'Deal competitors'
      where tenant_id = t.id and api_name = 'opportunityCompetitor' and label_singular = 'Opportunity competitor' and label_plural = 'Opportunity competitors';
    update object_metadata set label_singular = 'Deal split', label_plural = 'Deal splits'
      where tenant_id = t.id and api_name = 'opportunitySplit' and label_singular = 'Opportunity split' and label_plural = 'Opportunity splits';
    update object_metadata set label_singular = 'Deal team member', label_plural = 'Deal team'
      where tenant_id = t.id and api_name = 'opportunityTeamMember' and label_singular = 'Opportunity team member' and label_plural = 'Opportunity team';

    -- Relation fields that point at a deal.
    update field_metadata set label = 'Deal'
      where tenant_id = t.id and api_name = 'opportunityId' and label = 'Opportunity';
    update field_metadata set label = 'Converted deal'
      where tenant_id = t.id and api_name = 'convertedOpportunityId' and label = 'Converted opportunity';

    -- Lead field mapping target picker: the option label only.
    update field_metadata set options = (
        select jsonb_agg(case when o->>'value' = 'opportunity' and o->>'label' = 'Opportunity'
                              then jsonb_set(o, '{label}', '"Deal"') else o end order by ord)
        from jsonb_array_elements(options) with ordinality as e(o, ord))
      where tenant_id = t.id and api_name = 'targetObject' and jsonb_typeof(options) = 'array'
        and exists (select 1 from jsonb_array_elements(options) x where x->>'value' = 'opportunity' and x->>'label' = 'Opportunity');

    update pipeline set description = 'Default deal pipeline'
      where tenant_id = t.id and description = 'Default opportunity pipeline';
  end loop;
end
$$;
