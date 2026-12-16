-- Deleting a workspace now starts a grace period instead of leaving a dead row forever.
-- purge_after is when the scheduled job removes the data and frees the address; clearing deleted_at restores it.
alter table tenant
  add column deleted_at timestamptz,
  add column purge_after timestamptz,
  add column deleted_by_user_id uuid,
  add column deletion_notice_sent_at timestamptz,
  add column deletion_reminder_sent_at timestamptz;

create index tenant_purge_due_idx on tenant (purge_after) where status = 'deleted';

-- Workspaces deleted before this change were never purged: give them a full grace period from now.
update tenant set deleted_at = updated_at, purge_after = now() + interval '30 days',
  deletion_notice_sent_at = now(), deletion_reminder_sent_at = null
where status = 'deleted' and purge_after is null;
