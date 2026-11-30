-- W21-A: optional monthly AI credit limit per workspace. Null means no limit.
alter table ai_settings
  add column monthly_credit_limit bigint check (monthly_credit_limit is null or monthly_credit_limit > 0);
