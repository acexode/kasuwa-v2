-- W20-D: a topic can be marked "always sent" (billing and account mail). Those topics have no opt-out.
alter table unsubscribe_topic add column always_sent boolean not null default false;
