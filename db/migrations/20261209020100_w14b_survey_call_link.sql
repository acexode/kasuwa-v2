-- W14-B: CSAT collected straight after a call (voice or SMS follow-up) belongs to the call, not to a ticket.
alter table survey_response add column call_id uuid references call_record(id) on delete set null;
create index survey_response_call_idx on survey_response (tenant_id, call_id) where call_id is not null;
