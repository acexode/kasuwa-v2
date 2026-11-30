-- Templates can be created in Kasuwa and submitted to Meta; we keep when it was submitted and Meta's reason when it is refused.
alter table channel_template
  add column submitted_at timestamptz,
  add column status_reason text;
