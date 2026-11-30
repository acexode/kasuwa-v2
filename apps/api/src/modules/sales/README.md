# Sales core (W4-1): `modules/sales` and `modules/leads`

Standard objects (registered in `sales/standard-objects.ts`, tables in `20261130010000_w41_sales_core.sql`): `lead`, `household`, `tag`,
`contactRole`, `pipeline`, `pipelineStage`, `competitor`, `opportunityCompetitor`, `opportunitySplit`, `opportunityTeamMember`,
`leadAssignmentRule`, `leadFieldMapping`. `person`/`company`/`opportunity` gained fields in `core/metadata/standard-objects.ts`
(`person` is labelled Contact, `company` Account; API names unchanged). Generic CRUD is the records API; the services below add the logic.

Existing tenants: the migration relabels person/company. New objects and fields reach them through `MetadataService.syncStandardObjects(tx, tenantId)`
(insert-only, idempotent), which wave 5 must run once per tenant.

## Rules enforced as write hooks (`sales.hooks.ts`, `leads/lead.hooks.ts`)
- opportunity: stage must belong to the opportunity's pipeline (default pipeline when `pipelineId` is null, seeded on first use); sets `probability`, `stageEnteredAt`,
  `weightedAmount` (bigint maths), clears rotting; a closed stage (won or lost) requires `winLossReason`.
- company: `parentAccountId` cannot self-reference or create a cycle; depth limit 12.
- tags: `tagIds` must exist; tag names unique (case-insensitive). split: each 0..100 and total never above 100. team: one row per member per deal.
- lead: converted leads are read-only; only the conversion service can set `isConverted`/`CONVERTED`. New leads without an owner are assigned by the rules.
- leadFieldMapping must point at real, writable fields of the same type; leadAssignmentRule config is validated per method.

## HTTP (all under `/api/v1`, tenant routes)
`/sales/pipelines` (CRUD, `PUT .../stages`, `GET .../board`), `/sales/accounts/:id/{hierarchy,relationship-map,summary}`, `/sales/contacts/:id/summary`,
`/sales/opportunities/:id/{relationship-map,guidance,splits}`, `/sales/households/:id/members`, `/sales/tags/apply`, `/sales/rotting/scan`,
`/leads/:id/{convert-preview,convert,assign}`, `/leads/assign/rerun`, `/leads/capture`, `/leads/capture-config[/rotate-secret]`,
public `POST /public/leads/missed-call/:tenantSlug` (header `x-kasuwa-hook-secret`). Pipeline and capture admin need the `SALES_ADMIN` flag.

## Ports
Provided: `LEAD_PORT` (`leads/lead.port.ts`, bound to `LeadCaptureService` inside `LeadsModule`).
Consumed (string tokens, optional, safe fallbacks): `SALES_TICKETS_PORT`, `CONSENT_PORT`, `SCORING_PORT`, `TERRITORY_PORT`, `TELEPHONY_PORT` (`sales/ports.ts`).
Missing or failing ports show as "not configured" in the summary and make territory rules skip; they never allow contact.

## Workflow
Trigger `ext.lead_converted` (settings `source`), actions `ext.lead_convert`, `ext.lead_assign_by_rule`. Outbox events: `lead.converted`, `opportunity.rotting`.
Timeline types: `lead.converted`, `lead.conversion-source`, `lead.recaptured`, `opportunity.rotting`.

## Jobs
`w41-deal-rotting` worker (6-hourly, idempotent) flags deals past their stage's `rotAfterDays` and notifies the owner; `POST /sales/rotting/scan` runs it now.
