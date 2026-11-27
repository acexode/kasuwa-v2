-- Reverse lookup (which events touch this record) and the destroy/merge clean-up scan by record.
create index if not exists cerl_record_idx on calendar_event_record_link (tenant_id, object, record_id);
