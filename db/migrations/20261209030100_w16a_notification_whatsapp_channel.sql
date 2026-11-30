-- WhatsApp joins in-app, push and email as a notification channel.
alter table notification_preference drop constraint notification_preference_channel_check;
alter table notification_preference add constraint notification_preference_channel_check check (channel in ('in_app','web_push','email','whatsapp'));
