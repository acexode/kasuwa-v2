-- The gateway webhook has no tenant context: it finds the invoice by its unguessable reference.
create function kasuwa_billing_invoice_lookup(p_reference text)
returns table (id uuid, tenant_id uuid)
language sql stable security definer set search_path = public as
$$ select i.id, i.tenant_id from billing_invoice i where i.reference = p_reference $$;
revoke all on function kasuwa_billing_invoice_lookup(text) from public;
grant execute on function kasuwa_billing_invoice_lookup(text) to kasuwa_app;
