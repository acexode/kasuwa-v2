# Platform architecture: Kasuwa, WFM and Relay

**Read this file whenever we discuss architecture, integration or where a feature should live.**
It is the single place for the three-system picture. Update it when a decision is made.

Status key used below:
- **[Owner]** stated by the product owner. Treat as a decision.
- **[Code]** verified by reading the repo on the date given.
- **[Proposed]** my reading or suggestion. Not agreed. Confirm before building on it.

---

## 1. The three systems  [Owner]

There are three repositories that are meant to be **one project**:

| # | System | What it is | Repo | State |
|---|---|---|---|---|
| 1 | **Kasuwa** | The CRM. The **main system**. | `C:\dev\ideas\Kasuwa-CRM` | In development |
| 2 | **WFM** | Workforce management (forecasting, scheduling, adherence, agent portal, vendors, desktop activity). | `C:\dev\freelance\WFM` | Built separately, **in production** |
| 3 | **Relay** | The telephony system (the dialler), now also an omnichannel inbox. | `C:\dev\ideas\relay` (GitHub `acexode/dialler`) | Built separately, **in production** |

- WFM and Relay were built **before** the decision to build Kasuwa.
- All three are supposed to be parts of one project, with **Kasuwa as the main system**.
- WFM and Relay are to be **connected to Kasuwa later**. We integrate; we do not rebuild them (also in `CLAUDE.md` section 2).
- WFM is described as "a child of Kasuwa" in the sense of product hierarchy, even though it was built first.
- **Standalone first [Owner, 2026-12-15, "very important"]:** WFM and Relay are children of the CRM **and also standalone products**. A client may want **Relay alone** (or WFM alone). We cannot force Kasuwa, or the other product, on them. Inside a Kasuwa customer, Relay and WFM are **integrations / add-ons** to the CRM. See section 1b, which governs everything below.

> **Repo path [Owner, 2026-12-12]:** Relay is `C:\dev\ideas\relay`. `C:\dev\ideas\Dialler` is an **older checkout of the same GitHub repo** (last commit 30 Oct 2026, 268 commits; `relay` is at 11 Dec, 686 commits). `CLAUDE.md` and the feature spec still say `../Dialler`; treat that as stale.

## 1b. Standalone products, optional integrations  [Owner, 2026-12-15]

**The rule:** every system must work fully on its own. Connecting them is optional and per customer.

Deployment modes a customer can be in:

| Mode | What they buy | Who owns people data |
|---|---|---|
| Relay alone | Relay | Relay (as today: its own users, agents, skills, teams) |
| WFM alone | WFM | WFM (as today: its own auth, agents, sites, skills, teams) |
| Kasuwa alone | Kasuwa | Kasuwa |
| Kasuwa + Relay | Kasuwa with the Relay add-on | **Kasuwa** owns identity and structure; Relay keeps telephony runtime |
| Kasuwa + WFM | Kasuwa with the WFM add-on | **Kasuwa** owns identity and structure; WFM keeps schedules |
| All three | Everything | Kasuwa owns identity and structure; WFM owns schedules; Relay owns telephony runtime |
| Relay + WFM, no Kasuwa | Possible | Each keeps its own people; a direct Relay-to-WFM link may be needed (not designed) |

**Consequences for design (these are requirements, not suggestions):**
1. **No hard dependency in either direction.** Relay and WFM must keep working with no Kasuwa present. Nothing we build for the integration may make them require Kasuwa at runtime, at login or in their schema.
2. **Kasuwa must work with neither connected.** Relay and WFM are optional add-ons switched on **per tenant** (the pattern already used by Relay's `tenant_modules`, and by Kasuwa's ports that report `configured: false`). With them off, Kasuwa shows no Relay or WFM screens, and no empty states that depend on them.
3. **"Kasuwa owns people" applies only when the add-on is connected.** When connected, the connected tenant's people screens in Relay or WFM become read-only or hidden for the fields Kasuwa owns. When not connected, they behave exactly as today. Connecting is reversible: disconnecting returns ownership to the standalone product without data loss.
4. **Integrate through ports and adapters on our side.** Kasuwa talks to Relay and WFM only through narrow interfaces (the `WfmPort` pattern already in Kasuwa), with an adapter per product and a "not configured" fallback. Changes needed inside Relay or WFM are **additive and opt-in** (a connector switch, an extra credential, extra events). They must not change behaviour for standalone customers.
5. **Standalone identity stays.** Relay keeps its own login and Azure OIDC; WFM keeps its own auth-service. When connected, a shared login (SSO) is layered on top; it does not replace the standalone login for customers who do not buy Kasuwa.
6. **Standalone product value must not shrink.** Overlap (Relay's inbox, leads, scripts, QA, KB; WFM's people screens) stays fully functional standalone, even if Kasuwa's version wins inside a connected tenant.
7. **Naming:** in product and sales language, Relay and WFM are "add-ons/integrations to Kasuwa" and also "standalone products". Avoid wording that makes either look like a mere module of the CRM.

> Owner's message (2026-12-15) said "the relay and zoho are integrations or addons to the crm". **Zoho is not WFM** (WFM is the owner's own tool, `C:\dev\freelance\WFM`). What Zoho refers to here is **not yet clarified**; do not assume. The standalone rule above applies to WFM and Relay regardless.

### Existing contract in the feature spec  [Code: `kasuwa-feature-spec.md` lines 10, 101, 105]

- CRM is the system of record for **contacts, accounts, programmes, consent and dispositions**.
- The dialler (Relay) is the system of record for **call legs, pacing and media**.
- WFM is the system of record for **schedules and adherence**.
- They exchange events over a shared event bus (the dialler already uses Redpanda/Kafka), and are meant to share **one identity provider and one tenant/programme directory**.
- Kasuwa consumes WFM data (schedules, adherence, aux codes) and pushes agent-state events to it.

The owner's statement and this contract agree. The hard part is the last point: today **nothing is shared yet** (see sections 3 and 4).

---

## 2. What WFM is  [Code: read 2026-12-12, commit `fe98df2`, branch dev]

An in-house **WFM and Support Operations Platform**, built as an Assembled replacement. Turborepo monorepo, Node 22, TypeScript strict, Express 5, PostgreSQL 16, Redis 7, **Kafka**. Microservices, **one Postgres database per service**, services never read each other's database.

### Services and ports (local dev)

| Service | Port | DB | Owns |
|---|---|---|---|
| auth-service | 4510 | wfm_auth | Tenants, users, JWT, SSO, refresh tokens |
| workforce-service | 4511 | wfm_workforce | Agents, teams, sites, skills, agent-queue/channel/skill links, CSV import |
| forecasting-service | 4501 | wfm_forecasting | **Clients, campaigns, queues**, forecast runs, staffing requirements, volume actuals, shift patterns, compliance policies |
| scheduling-service | 4502 | wfm_scheduling | Schedules, shift slots, templates, business rules, time off, shift swaps, VTO |
| realtime-service | 4503 | wfm_realtime | Live agent status events, adherence snapshots, interval actuals |
| agent-portal-service | 4504 | wfm_agent_portal | Agent self-service (schedule, time off, swaps) |
| vendor-service | 4505 | wfm_vendor | BPO vendor management and scoped views |
| ai-copilot-service | 4506 | wfm_ai_copilot | Response suggestions, knowledge retrieval |
| notification-service | 4507 | wfm_notification | Email, Slack, Teams, in-app |
| analytics-service | 4508 | wfm_analytics | Historical analytics and the **desktop activity** module |
| admin-service | 4509 | wfm_admin | Users admin, integration configs, API keys, audit log, feature flags, system config |
| api-gateway | 8000 | n/a | Kong (JWT, rate limit, CORS) |
| web | 3000 | n/a | React 18 + Vite frontend |

Deployment: Docker images per service, Kubernetes/Helm, Terraform stub (AWS: EKS, RDS, ElastiCache, MSK). Pushing to the `ogt` remote's `main` deploys to production behind an approval gate. Work goes on `dev`.

### Core data model

Two hierarchies exist in WFM:

- **Demand side (forecasting-service):** `Client` -> `Campaign` -> `Queue` (many-to-many through `CampaignQueue`, with a planning unit). A queue has channel, SLA target (seconds and percent), AHT, shrinkage, concurrency, timezone.
- **People side (workforce-service):** `Agent` (email unique per tenant; `siteId`, `vendorId`, `timezone`, `contractedHoursPerWeek`, `role`, `status`, `userId`, plus `importedId` / `externalSource` for mapping to outside systems), `Team` (has one `campaignId`, a manager agent), `Site` (timezone, weekly operating hours, dated overrides), `Skill` (just a name), and link tables `AgentSkill`, `AgentQueue`, `AgentChannel`, `AgentTeam`, `TeamQueue`, `AgentRestrictedSite`.

Agent status enum: `AVAILABLE, ON_CALL, ON_CHAT, ON_BREAK, IN_MEETING, TRAINING, OFFLINE`.

### Identity and tenancy

- Own **auth-service** with its own `tenants` and `users` tables, **own JWT** (`sub`, `tenantId`, `roles`), shared `JWT_SECRET` across services, `x-tenant-id` header at login.
- Roles: `ADMIN > WFM_ANALYST > MANAGER > SUPERVISOR > VENDOR > EXEC > AGENT`.
- A person who logs in (`User`) and a person who is scheduled (`Agent`) are **separate records**, linked by `Agent.userId`.
- Tenancy is enforced in application code: every table has `tenant_id`, repositories always filter by it. (Kasuwa uses Postgres RLS instead.)

### How data gets in and out today

- **Kafka topics** (`@wfm/shared-types/events`): `schedule.published`, `agent.status.changed`, `ticket.volume.updated`, `timeoff.*`, `adherence.breach`, `forecast.run.completed`, `audit.event`, `agent.created/updated/imported`, `shift.swap.accepted`, `vto.offer.claimed`, `compliance.evaluated`. Envelope: `eventType, tenantId, correlationId, publishedAt, payload`. Consumers must be idempotent.
- **Live status in:** `POST /api/v1/realtime/agent-status` (roles ADMIN, SUPERVISOR, MANAGER). Comment in code says it is for "live board demos / CCaaS adapters". Body carries `agentId`, `status`, `previousStatus`, `queueId`, `contactId`, `occurredAt`. This is the natural door for Relay or Kasuwa to push agent state.
- **Volume in:** `POST /api/v1/forecast/volume-actuals` and an import endpoint; campaign workload volumes endpoints. This is where call/contact volumes from Relay/Kasuwa would go.
- **Read out:** `GET /api/v1/realtime/{agents,queues,adherence}` (supervisor roles, user JWT).
- **Service-to-service:** `/internal/v1/*`, guarded by a shared `INTERNAL_API_KEY`, never routed through Kong.
- **Admin:** `integration_configs` table (per tenant, key/category/status/config JSON/last sync) and API keys (list/regenerate).
- **Desktop activity:** a C# Windows collector on agent PCs sends data to analytics-service (per-tenant feature flag, off by default). Guardrails: no keystroke/audio/webcam capture, no productivity scoring, never changes adherence.

---

## 3. How WFM and Kasuwa line up  [Proposed]

Not agreed. This is my reading of the code, to be confirmed with the owner.

| Concept | Kasuwa | WFM | Notes |
|---|---|---|---|
| Customer/workspace | `tenant` | `tenants` (auth-service) | Different IDs and different tables. Needs a mapping. |
| Login identity | `user` + `tenant_member` | `users` (auth-service) | Different password stores and tokens. No SSO between them yet. |
| Person doing the work | member (agent = a member with an agent role and routing profile) | `Agent` (separate from `User`) | Join on **email**, or on `Agent.externalSource` + `importedId`. |
| Client of a BPO | `programme` (security boundary) | `Client` (forecasting) | Likely the same thing. |
| Campaign | `campaign` object / marketing campaigns | `Campaign` under a client | Name clash: WFM campaign is a staffing/forecast unit, Kasuwa campaign is outbound marketing/dialling. Decide the word. |
| Queue | `routing_queue` | `Queue` (forecasting) + `AgentQueue` | Both exist. Kasuwa queue is for routing; WFM queue is for forecasting. Need one source of truth. |
| Team | `team` | `Team` (has a campaign) | Close. |
| Skill | free-text list on member / programme member | `Skill` + `AgentSkill` | WFM has a managed list; Kasuwa does not. |
| Site | none (only a marketing "site" table) | `Site` with hours and timezone | **Kasuwa has no site concept.** WFM does. |
| Schedule / adherence | read through `WfmPort` | schedules, adherence | WFM is the system of record. |
| Agent state | agent state in the telephony module | `agent.status.changed` | Same idea, different vocabulary. |
| Event bus | Redis + BullMQ | Kafka | Different. Spec assumes Kafka as the shared bus. |
| Tenancy enforcement | Postgres RLS | app-level `tenant_id` filter | Different guarantees. |

---

## 4. Findings that affect the integration  [Code]

1. **The existing Kasuwa WFM adapter does not match WFM.** `apps/api/src/modules/telephony/wfm-http.adapter.ts` calls `GET /adherence/current` and `GET /adherence/history` with `x-kasuwa-tenant` and a bearer API key. I found neither route in WFM's route files. Its adherence read is `GET /api/v1/realtime/adherence` (user JWT, role-gated, tenant from the token); I did not find a per-member history endpoint of that shape (analytics-service may have one, not checked). So the adapter looks like it was written against an assumed contract. It is unbound in the dev environment (`WFM_BASE_URL` unset), so it would not have failed visibly.
2. **No shared identity.** WFM issues its own JWTs. A Kasuwa service call needs either a service credential WFM accepts, or a real shared identity provider.
3. **No tenant/programme directory in common.** Kasuwa tenant IDs and WFM tenant IDs are unrelated UUIDs. Members and agents have no common key except email.
4. **`/internal/v1` is deliberately private** (not behind Kong). Kasuwa should not call it; a public/partner surface is needed.
5. **Kafka vs Redis.** WFM already runs Kafka in production. Kasuwa does not use Kafka. The spec's "shared event bus" needs a decision (section 6).
6. **WFM is the system of record for people structure too** (agents, sites, skills, teams). That overlaps with what Kasuwa now models (members, teams, programme members, skills). We must decide who owns what before building more of the agent screens in Kasuwa. See open question Q1.

---

## 5. What Relay is  [Code: read 2026-12-12, `relay` main at `177e435`]

Called "Relay / Dialler" in its own docs. A high-scale dialler platform with an optional real-time translation layer, which has since grown into a **modular omnichannel inbox**. Its own handoff says the first pilot (OGTL CC, with BeFree and Afrinvest) went live around 11 Nov 2026, and a 7 Dec TODO list exists. A 23 Nov note said voice was "feature-complete but not yet proven on real calls"; I did not verify how that stands today.

### Stack and services

| Part | Tech | Role |
|---|---|---|
| `services/control-engine` | Elixir/OTP | Call control plane: one supervised session per call, ACD, outbound pacing, IVR |
| Edge/media | Kamailio, FreeSWITCH, RTPEngine | SIP edge, media. Tenant is resolved from the dialled number (DID) and carried as `X-Tenant-ID` |
| `services/translation-gateway` | Go | Real-time audio translation/transcription (optional per tenant) |
| `services/api` | NestJS | REST + WebSocket BFF. Auth, permissions, campaigns, agents, skills, teams, leads, dispositions, scripts, QA, KB, IVR, numbers/trunks, reports, inbox |
| `services/messaging` | | Web chat service (opt-in) |
| `apps/web` | Next.js | Agent console (browser softphone), supervisor/admin UI, inbox |
| Data | Postgres 16 (+pgvector), Redis, **Redpanda (Kafka API)**, **ClickHouse** | Rows in Postgres, live agent/call state in Redis, events in Redpanda, analytics in ClickHouse |

Local ports: Postgres 15432, Redis 16379, Redpanda 19092, ClickHouse 18123. Run with Docker Compose (telephony and messaging behind profiles). 206 SQL migrations (golang-migrate).

### Data model (tables worth knowing)

- **Tenancy/identity:** `tenants` (**id is TEXT**, e.g. a slug), `users` (global, email unique across all tenants), `user_tenants` (role `agent|supervisor|admin` per tenant), `idp_tenant_mappings` (Azure OIDC tenant -> Relay tenant, default role, email domains), `refresh_tokens`, `tenant_modules` (`voice, inbox, bots, ussd`, toggled by platform admin only), `roles` + `role_permissions` (custom roles).
- **People:** `agents` (per tenant; status `offline|available|dialing|on_call|wrap_up`; linked to a user), `skills` + `agent_skills` (**with a level**), `teams` + `team_members`, `agent_campaigns`, `agent_break_log` + `break_reasons`.
- **Dialling:** `campaigns` (parallel or predictive, pacing limits, optional translation), `campaign_skills`, `lead_sets`, `leads` (phone, name, attributes, status, disposition), `dispositions`, `dnc_numbers`, `inbound_callbacks`.
- **Calls:** `call_*` tables (customers, notes, transfers, CSAT, monitor sessions), `call_recordings`, `call_transcript_lines`, `voicemails`, `scripts` (+ versions, runs), QA reviews, IVR menus (nested up to 4 levels), `tenant_dids`, trunks and carriers.
- **Inbox (omnichannel):** `contacts` + `contact_identities`, `conversations`, `messages`, `channel_accounts` (WhatsApp via Twilio, SMS, email), `inbox_queues` + `inbox_queue_skills`, SLA policies, canned responses, WhatsApp templates, rate cards.
- **Knowledge:** `kb_documents`, `kb_chunks` (AI assist reads these mid-call).

### Identity and permissions

- Own login with a **15-minute access token** carrying `tenant_permissions`, role overrides and a permission-catalogue version (`perm_v`). Every page and action is gated by a permission code that tenant admins assign to roles. Nothing branches on a role name.
- Azure OIDC sign-in exists (`idp_tenant_mappings`). No machine-to-machine or API-key credential for outside systems was found (grep of the API source found none).

### Events  [Code: `schemas/`]

Redpanda topics with Protobuf schemas and one shared `EventMeta` wrapper (`event_id`, `tenant_id`, `occurred_at`, `source`, `schema_version`); consumers dedupe on `(tenant_id, event_id)`:
`calls.lifecycle`, `calls.quality`, **`agents.state`** (`AgentStateChanged`: agent, previous/new status, campaign, current call), `campaigns.pacing`, `assist.suggestions`, `translation.events`, `translation.transcripts`, `conversations.lifecycle`, `messages.events`, plus recording events.

### HTTP surface

`/api/v1`-style controllers for admin, agents, auth, calls, campaigns, leads, dispositions, scripts, qa, kb, reports (agent performance, real-time, inbound/outbound, time clock), inbox, modules, tenants and platform. `internal/*` routes are for FreeSWITCH and the dialler engine only.

---

## 5b. Relay vs Kasuwa vs WFM  [Proposed]

| Concept | Relay | Kasuwa | WFM |
|---|---|---|---|
| Tenant id | `tenants.id` TEXT | `tenant.id` UUID | `tenants.id` UUID |
| Login | own `users` (global email) + `user_tenants`; Azure OIDC | own `user` + `tenant_member` | own `users` per tenant |
| Roles | `agent/supervisor/admin` + custom roles with permission codes | role + permission flags | fixed 7 roles |
| Agent | `agents` row (status, campaign) | member with agent role | `Agent` entity |
| Agent states | offline, available, dialing, on_call, wrap_up (+ break log) | agent states in telephony module | AVAILABLE, ON_CALL, ON_CHAT, ON_BREAK, IN_MEETING, TRAINING, OFFLINE |
| Skills | `skills` + `agent_skills` with **level** | free text | `Skill` + `AgentSkill` |
| Teams | `teams` + members (+ team scope) | `team` | `Team` |
| Campaign | **dialling campaign** (parallel/predictive) | marketing/outbound campaign | **staffing/forecast unit** under a client |
| Client/programme | none found (campaigns are the grouping) | `programme` | `Client` |
| Queue | `inbox_queues`, call queues in the engine | `routing_queue` | `Queue` (forecast) |
| Contacts/leads | `contacts` (inbox), `leads` (per campaign, phone-keyed) | `person`, `lead` | none |
| Dispositions, scripts, QA, KB | has all | has all | none |
| Inbox/channels | WhatsApp (Twilio), SMS, email, web chat; bots and USSD planned | WhatsApp/SMS/email/inbox | none |
| Event bus | Redpanda/Protobuf | Redis/BullMQ | Kafka/JSON |
| Tenant isolation | `tenant_id` on rows, tenant resolved at the SIP edge | Postgres RLS | app-level `tenant_id` |

---

## 5c. Findings from reading Relay  [Code]

1. **Relay overlaps Kasuwa far more than the spec assumed.** The spec treats the dialler as "call legs, pacing and media". Relay also contains contacts, leads, dispositions, scripts, QA, a knowledge base, an omnichannel inbox (WhatsApp, SMS, email), its own roles and permissions, agents, skills, teams and reports. Kasuwa has its own version of most of these. The data-ownership split in section 1 therefore needs revisiting per entity (Q1, Q9).
2. **Three tenant models, three user stores.** Relay tenant ids are text slugs, WFM's and Kasuwa's are UUIDs. Relay users are global by email; the others are per tenant. There is no shared directory today.
3. **Relay is the live source of agent state and calls.** It already publishes `agents.state` and `calls.lifecycle` with a clean, versioned, deduplicated envelope. That is the natural feed for Kasuwa (call records, screen pop, wallboards) and for WFM (adherence).
4. **No outside-facing machine credential in Relay's API** (nothing found for API keys or service tokens). A system like Kasuwa would either use the event bus, or Relay needs a service credential added.
5. **Relay's agent states differ from WFM's.** Relay has `dialing` and `wrap_up` and a break log with reasons; WFM has chat, meeting and training states. A mapping is needed for adherence.
6. **Skills with levels in Relay, plain tags in Kasuwa, a managed list in WFM.** Three shapes for one idea.
7. **The module system** (`voice, inbox, bots, ussd`, platform admin toggles) is a useful pattern for Kasuwa's per-tenant features.

---

---

## 6. Open questions to settle  [Proposed]

- **Q1. DECIDED (2026-12-15): who owns people data.** When Kasuwa is connected, **Kasuwa owns who a person is** (person record, login, roles, client/programme and team membership, skills). **WFM owns schedule-related facts** (schedules, shifts, time off, swaps, contracted hours, site, BPO vendor). **Relay owns the telephony runtime** (SIP credentials, live call state, ACD ring order and the skill levels used for ringing, projected from Kasuwa). Kasuwa keeps one mapping table linking each member to their Relay agent and WFM agent. Changes flow outward as events; live state flows back. First connection for an existing customer is a one-time import matched by email. **Condition:** all of this applies only to tenants where the add-on is connected; standalone, each product owns its own people (section 1b).
- **Q2. One identity provider.** Move WFM onto Kasuwa's login (SSO/OIDC), or Kasuwa trusts WFM's auth-service, or a separate IdP for both?
- **Q3. Tenant mapping.** Is one Kasuwa workspace exactly one WFM tenant? Where is the mapping stored?
- **Q4. Client/programme and campaign.** Is WFM `Client` the same thing as Kasuwa `programme`? What do we call WFM's `Campaign` to avoid clashing with marketing campaigns?
- **Q5. Event bus.** Adopt Kafka for Kasuwa, bridge Kafka to Kasuwa's queues, or integrate over HTTP/webhooks only?
- **Q6. Direction of agent-state flow.** Relay -> WFM directly, Relay -> Kasuwa -> WFM, or both?
- **Q7. Where the user sees what.** Is WFM embedded in the Kasuwa shell (iframe, micro-frontend, native screens) or linked out?
- **Q8. Mapping key.** Use email, or add an explicit external-ID mapping table on both sides?
- **Q9. Overlap with Relay.** Relay ships an inbox, contacts/leads, dispositions, scripts, QA and a KB. Per entity: does Kasuwa or Relay own it? Does Kasuwa's inbox replace Relay's, sit on top of it, or stay separate for different clients?
- **Q10. Which agent id is canonical?** Relay `agents.id`, WFM `Agent.id` and Kasuwa member id all exist. Which one do events carry, and where is the mapping kept?
- **Q11. Relay credentials for Kasuwa.** Relay has no API key or service token. Add one, use the event bus only, or use Azure OIDC/SSO as the shared identity?
- **Q12. Agent-state vocabulary.** One shared state list, or a documented mapping between Relay's, WFM's and Kasuwa's?
- **Q13. Stale paths.** Update `CLAUDE.md` and the spec from `../Dialler` to `../relay`, and decide whether `C:\dev\ideas\Dialler` can be removed.

---

## 7. Rules for working on this  [Owner / Proposed]

- Kasuwa is the main system. WFM and Relay are connected to it, not rebuilt inside it.
- **WFM and Relay are also standalone products. Never design anything that forces Kasuwa on a Relay-only or WFM-only customer, or forces them on a Kasuwa customer (section 1b).** Every integration feature is optional per tenant, has a "not connected" state, and is additive in the other product.
- Before designing or building anything that touches people, queues, schedules, sites, skills, calls or agent state, **check this file and the owning system first**, and say which system owns the data.
- Do not edit WFM or Relay from Kasuwa sessions unless the owner asks. Read them to learn the contracts.
- Keep this file current. Add what we decide under the question it answers.

---

## 8. Parked for later: is WFM's architecture overkill?  [Discussion 2026-12-15, to revisit]

**Status update [Owner, 2026-12-15]:** the owner's direction is **"better to move now than later"**: consolidate WFM now, while its production data is small. The merge list, order and deploy plan are **not yet written**; the next step is a read-only consolidation plan. The plan is now written: **`docs/WFM-CONSOLIDATION-PLAN.md`** (research by a subagent; each claim marked verified or assumed; owner has not reviewed it yet). (Original status below: parked.)

**Status:** not decided. Parked by the owner to revisit. Based on reading the repo only; I have not seen production load, team size or hosting cost.

**New fact from the owner [Owner]:** WFM is in production but **hosts only a small amount of data**. That lowers the cost and risk of restructuring it (migrations, merging databases), so a rewrite or consolidation is more realistic than I first assumed. Re-weigh the "do not rewrite" advice below in that light.

**What suggests overkill [Code]:**
- 11 Node services, 11 databases, plus Kong and Kafka. Most are small CRUD apps (admin, vendor, notification, agent-portal, workforce, scheduling, auth) sharing one tenant model, one login and shared packages.
- Its own docs show the cost: a `dev:lite` mode because everything does not fit on a 16 GB machine; every service needs the same `JWT_SECRET` and its own migrations, Dockerfile and CI job; mismatched shared keys silently blank agent names on the live board.
- Related data is split: a team's campaign lives in the forecasting DB, so workforce stores a bare id and checks it over HTTP on every write (a join turned into a network call).
- Two git remotes that drift (`origin` and `ogt`), 11 images, production deploy gated per service.

**What is justified [Code]:** realtime (constant agent-status stream), analytics and desktop-activity (high-volume ingestion), forecasting (compute-heavy batches). These could stay separate.

**Candidate direction (not agreed):** merge auth, admin, workforce, scheduling, agent-portal, vendor and notification into one modular application; keep realtime, analytics and forecasting separate. Because the data is small, this could be done as a planned consolidation rather than only opportunistically.

**Integration implication [Proposed]:** do not make Kasuwa call many WFM services. Add **one connector API inside WFM** (single stable surface, per-tenant switch, invisible to standalone customers, additive only, per section 1b). Kasuwa keeps one port and one adapter. Merging WFM services later then does not break Kasuwa. The same connector idea applies to Relay.

**Questions to settle when we revisit:**
1. Consolidate WFM now (small data) or leave it and only add the connector?
2. Which services merge, and does the production deploy process (`ogt/main`) need to change first?
3. Who else works on WFM, and is the many-service split there for a team-ownership reason?
4. Build the connector before or after any consolidation?

