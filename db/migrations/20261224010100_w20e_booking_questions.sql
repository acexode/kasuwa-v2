-- W20-E: extra questions a booking page asks, and the answers a booker gave.
alter table booking_page add column questions jsonb not null default '[]';
alter table booking add column answers jsonb not null default '[]';
