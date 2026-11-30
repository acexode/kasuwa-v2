-- W7-A: client approval state for call scripts (BPO client portal). Additive; existing scripts stay 'none'.
alter table call_script
  add column client_approval_required boolean not null default false,
  add column client_approval_status text not null default 'none' check (client_approval_status in ('none', 'pending', 'approved', 'rejected')),
  add column client_approval_version integer,
  add column client_approval_submitted_at timestamptz,
  add column client_approval_decided_at timestamptz,
  add column client_approval_comment text,
  -- portal user id: portal users live outside tenant_member, so no foreign key
  add column client_approval_decided_by uuid;
create index call_script_approval_idx on call_script (tenant_id, programme_id) where client_approval_status = 'pending';
