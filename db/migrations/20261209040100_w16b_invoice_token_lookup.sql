-- The customer invoice page knows only the 192-bit token, before any tenant is chosen. This definer function returns the tenant id
-- for a live, issued invoice and nothing else; every further read runs under that tenant's RLS.
create function kasuwa_invoice_tenant_by_token(p_token text)
returns uuid
language sql stable security definer set search_path = public as
$$ select i.tenant_id from invoice i where i.public_token = p_token and i.deleted_at is null and i.status <> 'DRAFT' limit 1 $$;
revoke all on function kasuwa_invoice_tenant_by_token(text) from public;
grant execute on function kasuwa_invoice_tenant_by_token(text) to kasuwa_app;

-- Definer functions run as the table owner, which FORCE RLS would filter to nothing; this policy covers the owner role only.
create policy owner_lookup on invoice for select to kasuwa_owner using (true);
