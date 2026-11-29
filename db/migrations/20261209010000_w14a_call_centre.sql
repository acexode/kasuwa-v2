-- W14-A: call centre screens. Scripts get a "runs on" target and an edit trail; voice queues get routing strategy and
-- long-wait rules; the caller journey (main menu and its keys) lives in one config row per workspace.

alter table call_script add column queue text;
alter table call_script add column direction text check (direction is null or direction in ('INBOUND', 'OUTBOUND', 'BOTH'));
alter table call_script add column updated_by_name text;
alter table call_script_version add column updated_at timestamptz not null default now();

alter table routing_queue add column routing_strategy text not null default 'LONGEST_IDLE'
  check (routing_strategy in ('LONGEST_IDLE', 'SKILLS_FIRST', 'ROUND_ROBIN', 'ACCOUNT_OWNER'));
alter table routing_queue add column callback_after_seconds integer check (callback_after_seconds is null or callback_after_seconds between 0 and 86400);
alter table routing_queue add column voicemail_after_seconds integer check (voicemail_after_seconds is null or voicemail_after_seconds between 0 and 86400);
alter table routing_queue add column sl_target_pct integer not null default 80 check (sl_target_pct between 1 and 100);
alter table routing_queue add column sl_target_seconds integer not null default 20 check (sl_target_seconds between 1 and 3600);
alter table routing_queue add column menu_key text check (menu_key is null or menu_key ~ '^[0-9*#]$');

-- One caller journey per workspace: the number callers dial, the opening hours line, the main menu and its keys.
create table ivr_config (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  config jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by_name text
);
select kasuwa_enable_tenant_rls('ivr_config');
