-- Queue that handled the call, caller's mobile network, and after-call wrap time.
alter table call_record add column queue text;
alter table call_record add column carrier text;
alter table call_record add column wrap_seconds integer check (wrap_seconds is null or wrap_seconds >= 0);
