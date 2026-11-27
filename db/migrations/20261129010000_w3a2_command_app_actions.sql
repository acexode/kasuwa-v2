-- Commands contributed by apps run a logic function or open a front component.
alter table command_menu_item drop constraint if exists command_menu_item_action_type_check;
alter table command_menu_item add constraint command_menu_item_action_type_check
  check (action_type in ('RUN_WORKFLOW', 'OPEN_LINK', 'CREATE_RECORD', 'RUN_FUNCTION', 'OPEN_COMPONENT'));
