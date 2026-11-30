-- W8-B: bookkeeping for the storage sweep that physically deletes blobs of soft-deleted stored files.
alter table stored_file
  add column purged_at timestamptz,                      -- blob is gone (or was never ours to delete): the sweep skips the row from now on
  add column purge_now boolean not null default false,   -- erasure / explicit removal: skip the grace period
  add column purge_attempts int not null default 0,
  add column purge_next_at timestamptz,                  -- retry backoff
  add column purge_error text,
  add column origin_object text,                         -- record the file hung off; survives the attachment row for the legal-hold check
  add column origin_id uuid;

create index stored_file_purge_idx on stored_file (tenant_id, deleted_at) where deleted_at is not null and purged_at is null;
create index stored_file_key_idx on stored_file (tenant_id, storage_key);
