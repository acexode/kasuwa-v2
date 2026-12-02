-- The lookup function (definer = table owner) must read across tenants, like the other pre-tenant lookups.
alter table billing_invoice no force row level security;
