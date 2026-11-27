-- Screen-pop resolves a caller by the last nine digits of the primary phone; keep that lookup an index scan.
create index if not exists person_phone_tail_idx on person (tenant_id, right(regexp_replace(coalesce(phones->>'primaryPhoneNumber', ''), '\D', '', 'g'), 9));
