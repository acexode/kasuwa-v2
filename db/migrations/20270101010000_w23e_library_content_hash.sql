-- W23-E: generated documents remember what they were rendered from, so an unchanged document reuses its stored file.
alter table library_item add column if not exists content_hash text;
alter table library_item add column if not exists render_meta jsonb;
create index if not exists library_item_content_hash_idx on library_item (tenant_id, template_id, content_hash) where kind = 'GENERATED' and content_hash is not null;
