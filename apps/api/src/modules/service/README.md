# Customer service (W4-3)

Folders: `modules/service` (tickets, queues, SLAs, entitlements, macros, portal port), `modules/business-hours`, `modules/knowledge`, `modules/surveys`. One Nest module, `ServiceDeskModule` (global), registered in `modules/index.ts`.

## Ports

### Provided

| Token | Interface | Consumers |
|---|---|---|
| `BUSINESS_HOURS_PORT` (`business-hours/ports.ts`) | `addBusinessTime(tenantId, start, minutes, calendarId?)`, `businessMinutesBetween`, `isBusinessOpen`, `nextOpenTime`, `listCalendars` | W4-5, W4-6, W4-7 |
| `SERVICE_PORTAL_PORT` (`service/ports.ts`) | `listTickets / getTicket / createTicket / reply` for one portal contact (a `person` id), `searchKnowledge`, `getArticle`, `answer` | W4-8 |
| `ANSWER_BOT_PORT` (`service/ports.ts`) | `answer(tenantId, question, { locale?, includeInternal? })` returning `{ answer, citations[], confidence, handoff }` | W4-5 chatbot, W4-8 |

Tokens are `Symbol.for('<NAME>')`, so a consumer that declares its own token with the same name gets the same provider. Every method takes the tenant explicitly (workers have no request context). A null or unknown calendar id falls back to the tenant default calendar, then to 24x7. The portal port only returns the contact's own tickets, public messages and published public articles; the portal authenticates the contact itself.

### Consumed

| Token | Owner | Use here | Fallback until bound |
|---|---|---|---|
| `CHANNEL_SEND_PORT` | W4-5 | WhatsApp/SMS survey delivery (`sendText(tenantId, { channel, to, text })`) | invite is stored as `failed` with "Channel not configured" |
| `KB_EMBEDDER` (optional) | any | replace the local hashed embedding with a model (must return 256 dims) | built-in hash embedding |

## Model

- Standard objects (generic records API, views, workflows, permissions, import/export, reports): `ticket`, `ticketQueue`, `knowledgeArticle`, `surveyResponse`.
- Plain tenant tables with their own routes: business calendars, holiday sets/holidays, queue members, routing rules, SLA policies, ticket SLA timers, escalation rules, entitlements, macros, KB categories/versions/embeddings, surveys, survey invites, ticket messages, service settings.
- Ticket numbers come from a per-tenant counter in a `before insert` trigger, so they are gap-free per tenant and work for every write path.

## Behaviour worth knowing

- **Intake** (routing, assignment, SLA start, case entitlement spend) runs once per ticket, claimed through `ticket.intake_done`. It is called synchronously by `POST /tickets` and by the `record.created` subscriber for tickets made any other way.
- **SLA**: one `ticket_sla` row per milestone, measured in business time on the policy calendar. Pending/on-hold pauses (`pause_statuses` per policy); resuming re-adds the remaining business minutes. A public agent reply meets first/next response; solving meets resolution; reopening restarts it. The worker (`w43-service` queue, every minute) and `POST /service/sla/sweep` fire `sla.warning` and `sla.breached` outbox events (workflow triggers `ext.sla_warning` / `ext.sla_breached`), and run escalation rules (reassign, notify, raise priority). Each timer warns and breaches at most once.
- **Policy selection**: an active entitlement on the ticket's account (in date, not exhausted) wins; otherwise the first active policy (by `position`) whose filter-DSL criteria match the ticket.
- **Write hooks**: ticket status rules (closed is final, solved cannot return to new) and solved/closed timestamps; knowledge review flow (only valid transitions, approving needs `KB_PUBLISH` and a reviewer other than the author), so the flow cannot be bypassed through `/records/knowledgeArticle`.
- **Knowledge**: editing a published article sends it back to draft (it leaves the public KB until re-approved); every edit snapshots a version. Search is Postgres full text plus pgvector cosine on a local hashed bag-of-words embedding (the S7 gateway has no embeddings endpoint yet), merged with reciprocal-rank fusion.
- **Answer bot**: retrieval (public scope unless an agent asks for internal) then `AiGateway.complete` (purpose `kb.answer`), citations are the articles the model referenced; no hits or `NO_ANSWER` returns `handoff: true`.
- **Surveys**: sent when a ticket is solved. Email links carry a signed token; GET of the public page never records anything, POST records one answer per invite and creates a `surveyResponse` record (so reports and workflows see it) and sets `ticket.csatScore` for CSAT.
- **Inbound email to tickets**: channels listed in `service_settings.inbound_channel_ids` create tickets from `email.received`; a `[#123]` token in the subject appends to ticket 123 instead.
- **Workflow**: triggers `ext.sla_warning`, `ext.sla_breached`; action `ext.ticket_create`.
- Flags added: `SERVICE_ADMIN` (configuration), `KB_PUBLISH` (approve/reject articles). Admin receives both.

## Routes

`/business-hours/...`, `/tickets` (+ `:id/thread|reply|merge|split|children|assign|macros/:macroId|sla|suggested-articles|survey`), `/ticket-queues/:id/members`, `/ticket-routing-rules`, `/sla-policies`, `/escalation-rules`, `/entitlements`, `/macros`, `/service/settings`, `/service/sla/sweep`, `/knowledge/...`, `/surveys`, and unauthenticated `/public/surveys/:token`.

## Not done / limits

- Existing tenants get the new standard objects at boot (`ServiceMetadataBootstrap`), not through a migration.
- Public knowledge-base HTTP endpoints and the answer bot over HTTP for anonymous users are not exposed; W4-8 goes through the ports.
- Hours entitlements are consumed explicitly (`POST /entitlements/:id/consume`); there is no time-tracking UI.
