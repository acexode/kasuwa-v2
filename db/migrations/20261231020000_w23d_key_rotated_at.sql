-- W23-D: when the workspace data key last changed (shown on the Encryption page).
alter table tenant_data_key add column rotated_at timestamptz;
