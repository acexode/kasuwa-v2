-- W20-F: a workspace can pick which enabled model answers Smart and Fast work. Null keeps the built-in preference order.
alter table ai_settings
  add column default_smart_model text,
  add column default_fast_model text;
