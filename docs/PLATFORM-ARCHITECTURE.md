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
| 3 | **Relay** | The telephony system (the dialler). | `C:\dev\ideas\Dialler` (see note) | Built separately, **in production** |

- WFM and Relay were built **before** the decision to build Kasuwa.
- All three are supposed to be parts of one project, with **Kasuwa as the main system**.
- WFM and Relay are to be **connected to Kasuwa later**. We integrate; we do not rebuild them (also in `CLAUDE.md` section 2).
- WFM is described as "a child of Kasuwa" in the sense of product hierarchy, even though it was built first.

> Note on Relay's repo: the owner has not yet pointed me at the Relay code. `../Dialler` is the path the existing docs use; confirm it is Relay before reading it. **Relay has not been read yet** (section 5).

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

## 5. Relay  [Owner statement only]

The telephony system. Built separately, in production, to be connected later. **I have not read it.** Next step: the owner points me at the repo, I read it and add a section like section 2 plus a mapping table.

---

## 6. Open questions to settle  [Proposed]

- **Q1. Who is the master of people structure** (agents, teams, sites, skills, schedules)? Options: (a) WFM stays master and Kasuwa mirrors it read-only; (b) Kasuwa becomes master and pushes to WFM; (c) split by field.
- **Q2. One identity provider.** Move WFM onto Kasuwa's login (SSO/OIDC), or Kasuwa trusts WFM's auth-service, or a separate IdP for both?
- **Q3. Tenant mapping.** Is one Kasuwa workspace exactly one WFM tenant? Where is the mapping stored?
- **Q4. Client/programme and campaign.** Is WFM `Client` the same thing as Kasuwa `programme`? What do we call WFM's `Campaign` to avoid clashing with marketing campaigns?
- **Q5. Event bus.** Adopt Kafka for Kasuwa, bridge Kafka to Kasuwa's queues, or integrate over HTTP/webhooks only?
- **Q6. Direction of agent-state flow.** Relay -> WFM directly, Relay -> Kasuwa -> WFM, or both?
- **Q7. Where the user sees what.** Is WFM embedded in the Kasuwa shell (iframe, micro-frontend, native screens) or linked out?
- **Q8. Mapping key.** Use email, or add an explicit external-ID mapping table on both sides?

---

## 7. Rules for working on this  [Owner / Proposed]

- Kasuwa is the main system. WFM and Relay are connected to it, not rebuilt inside it.
- Before designing or building anything that touches people, queues, schedules, sites, skills, calls or agent state, **check this file and the owning system first**, and say which system owns the data.
- Do not edit WFM or Relay from Kasuwa sessions unless the owner asks. Read them to learn the contracts.
- Keep this file current. Add what we decide under the question it answers.
