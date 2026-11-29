-- W19-B: journey versions. A live journey is edited as a draft of its next version; publishing the draft snapshots a new
-- version. People already inside keep running on the version they entered, so enrolments record theirs.

alter table journey add column version integer not null default 1;
alter table journey add column draft jsonb;

create table journey_version (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  journey_id uuid not null references journey(id) on delete cascade,
  version integer not null check (version >= 1),
  name text not null default '',
  entry jsonb not null default '{}',
  definition jsonb not null default '{"start":null,"steps":[]}',
  goal jsonb,
  exit_criteria jsonb,
  published_by jsonb,
  published_at timestamptz not null default now(),
  unique (journey_id, version)
);
create index journey_version_tenant_idx on journey_version (tenant_id, journey_id);
select kasuwa_enable_tenant_rls('journey_version');

alter table journey_enrolment add column version integer not null default 1;
create index journey_enrolment_version_idx on journey_enrolment (journey_id, version);

-- Every journey that already exists is version 1 of itself.
insert into journey_version (tenant_id, journey_id, version, name, entry, definition, goal, exit_criteria)
  select tenant_id, id, 1, name, entry, definition, goal, exit_criteria from journey where deleted_at is null;
