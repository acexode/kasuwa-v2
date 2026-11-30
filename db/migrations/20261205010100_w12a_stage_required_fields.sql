-- W12-A: deal fields an admin requires before a deal may enter a stage (API field names). Enforced by the sales write hook.
alter table pipeline_stage add column required_fields jsonb not null default '[]';
