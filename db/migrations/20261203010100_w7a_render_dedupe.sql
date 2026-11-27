-- W7-A: a rendered PDF is identified by the template version and a hash of its content, so viewing the same
-- quote or invoice twice reuses one file. Rows from before this migration keep a null key and are never matched
-- (the next view renders and keys a fresh one).
alter table library_item add column render_key text;
create index library_item_render_key_idx on library_item (tenant_id, render_key) where render_key is not null and deleted_at is null;
