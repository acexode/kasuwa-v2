-- Email event reminders send through a hidden campaign (tracking, unsubscribe, bounce handling); keep those out of the Campaigns list.
alter table message_campaign add column if not exists event_reminder_id uuid references event_reminder(id) on delete cascade;
create index if not exists message_campaign_reminder_idx on message_campaign (event_reminder_id) where event_reminder_id is not null;
