# Kasuwa: Master Feature Specification (Twenty parity + Kasuwa scope)

**Status:** draft v2 · **Date:** 27 November 2026 · **Supersedes:** the module list in `kasuwa-main.md` §2.7 (that document is still the source for market research, pricing and compliance research)

**What this document is.** It is the single list of everything Kasuwa will ship. It combines two inputs:

1. **Everything Twenty CRM ships today.** This comes from a review of the full Twenty repository (`../twenty`, commit `4f3e962b`, 26 Nov 2026, 47,185 files, 21 packages).
2. **Everything in the Kasuwa PRD** (`kasuwa-main.md`), updated for two changes since it was written:
   - **The dialler is built and in UAT** (`../Dialler`).
   - **Workforce Management (WFM) is built and in production.**

**How to read the tables.** Every feature row has a Twenty status and a Kasuwa priority.

| Twenty column | Meaning |
|---|---|
| ✅ | Twenty has it, under the open-source licence (AGPL or MIT) |
| 🔒 | Twenty has it, but those files are **commercially licensed** (`/* @license Enterprise */`) |
| ◐ | Twenty has a partial, thin or app-only version |
| ❌ | Twenty does not have it (confirmed by searching the code) |

| Kasuwa column | Meaning |
|---|---|
| P0 | MVP |
| P1 | v1 |
| P2 | v2 |
| **Built** | Already exists in our own systems (dialler or WFM); integrate, do not rebuild |

The **Origin** of each feature is shown by the table it sits in. "Parity" means we match Twenty. "Beat" means Twenty has it and we go further. "Kasuwa" means a Kasuwa-only feature Twenty does not attempt.

---

## Contents

0. [Licence and clean-room rules](#0-licence-and-clean-room-rules)
1. [Executive summary](#1-executive-summary)
2. [What changed since kasuwa-main.md](#2-what-changed-since-kasuwa-mainmd)
3. [Architecture: Twenty's choices vs Kasuwa's](#3-architecture-twentys-choices-vs-kasuwas)
4. [Master feature catalogue](#4-master-feature-catalogue) (modules K1–K28)
5. [Where Kasuwa beats Twenty](#5-where-kasuwa-beats-twenty)
6. [Twenty features we deliberately skip](#6-twenty-features-we-deliberately-skip)
7. [Revised build order](#7-revised-build-order)
8. [Appendix: Twenty repository map](#8-appendix-twenty-repository-map)

---

## 0. Licence and clean-room rules

Twenty's licence has three tiers, and each needs a different handling rule. *This is an engineering summary, not legal advice. Have counsel review it before we commit to the approach.*

| Tier | What it covers | What we may do |
|---|---|---|
| **MIT** | `twenty-ui` (component library), `twenty-shared` (types, utilities), `twenty-sdk`, `twenty-client-sdk`, `twenty-cli`, `create-twenty-app`, every app under `twenty-apps/*` | We may copy, modify and ship this code in a proprietary product. We must keep the MIT copyright notice and licence text. **This is the only Twenty code that may enter our repo.** |
| **AGPL-3.0** | `twenty-server`, `twenty-front`, `twenty-front-component-renderer`, `twenty-companion`, `twenty-emails`, `twenty-zapier`, docs | **No copying, translating or close paraphrasing.** If modified AGPL code runs as a network service, our whole product's source must be offered to its users. Engineers may read it to understand *what* the product does. Kasuwa code must be written independently. |
| **Enterprise (commercial)** | 920 files: billing, SSO, row-level permissions, record sharing, private records, related-record paths, validation rules, audit and event logs, JWT key rotation, custom-domain UI | These files are **not open source at all**. Do not study them for implementation detail. We need these features (see K2 and K15), so we design them from the behaviour described in this document and from Salesforce and Zoho documentation. |

**Working rules for the team** (decided 27 Nov 2026)

1. Build agents **may read Twenty's AGPL source** in `../twenty` to see what a feature does and how it is built. They then **write Kasuwa's implementation independently**, in our own stack and structure. No copying, translating or close paraphrasing of code, comments or tests.
2. Build agents **must not open files headed `/* @license Enterprise */`** (commercial licence). Before reading any Twenty file, check its first line. Enterprise-covered features are built from this spec and from public Salesforce/Zoho documentation.
3. **Every branch is reviewed before merge**, including an automated copy-similarity scan against `../twenty`. Any violation is sent back to the agent to rewrite.
4. If we adopt the MIT `twenty-ui` or `twenty-shared` packages, do it as a declared dependency or a vendored folder with its `LICENSE` file intact, and record it in `THIRD_PARTY_NOTICES`.
5. Twenty's names and logos are trademarks. Do not use "Twenty" in product copy, and do not ship a look-alike of its UI.
6. Twenty's licence includes an "Application Exception". It lets anyone build proprietary *apps that run on Twenty*. It does **not** help us, because we are building a competing platform, not an app.

---

## 1. Executive summary

**Twenty is now much more than the "metadata-engine reference" `kasuwa-main.md` describes.** In November 2026 it ships:

- **A full no-code data platform.** It has runtime custom objects, 25 field types, formula and rollup fields compiled to SQL, validation rules, 5 view types, page layouts with 26 widget types, and dashboards.
- **A real workflow engine.** It has 4 trigger types, 24 action types, versioning, retries, human-input forms and a visual builder.
- **A heavy AI layer.** It supports 10 LLM (large language model) providers, agents that hold RBAC (role-based access control) roles, skills, an MCP (Model Context Protocol) server and client, a Python code interpreter, and credit metering.
- **An apps platform.** It has manifests, sandboxed logic functions and UI components, and a marketplace with paid apps.
- **Email.** It has Gmail, Microsoft and IMAP two-way sync, bulk campaigns with tracking, shared inboxes and custom sending domains.
- **Enterprise-grade permissions,** but these are commercially licensed.

**Twenty has essentially none of what makes Kasuwa Kasuwa.** It has no:

- telephony, dialler, contact-centre routing, ticketing, SLAs, QA or WFM;
- native WhatsApp Cloud API, SMS or USSD (its WhatsApp is a personal-account sync through a third party, Unipile);
- BPO programme isolation (it has no sub-tenancy);
- FX conversion, local payments, e-invoicing or African compliance;
- approval processes, Blueprint-style guided stage transitions, role hierarchy, teams or territories;
- native mobile app or offline mode;
- Zoho or Salesforce importers.

**So Kasuwa ships three things:**

1. **Parity with Twenty's CRM platform** (about 55% of the feature rows below). This is the table stakes buyers will compare us on.
2. **"Beat" versions** of Twenty features where African and BPO buyers need more. Examples: database-enforced isolation instead of application-layer filters; FX and dated rates instead of a bare currency code; approvals and Blueprint instead of a validation expression; reports with pivots and scheduled delivery instead of single-object charts.
3. **The Kasuwa-only layer**: contact centre (dialler already built), WFM (already built), omnichannel inbox (WhatsApp, SMS, USSD), ticketing and SLAs, QA, BPO tenancy, the client portal, payments, e-invoicing, the compliance suite, offline mobile and African localisation.

---

## 2. What changed since kasuwa-main.md

| Area | kasuwa-main.md assumed | Now |
|---|---|---|
| Dialler / telephony (M9) | To be built: a TypeScript dialler service driving FreeSWITCH over ESL (its event-socket interface) | **Built and in UAT.** It has an Elixir/OTP call-control engine, Kamailio and FreeSWITCH, a NestJS backend-for-frontend, a Next.js agent and supervisor console, Redpanda, a ClickHouse analytics pipeline and Postgres with pgvector. It also has a Go gateway for real-time translation, and a transcribe-only mode for AI assist during calls. Shipped so far: inbound number → campaign routing, a recording notice, an outbound route switchable from the app, and a pilot client with AI assist that reads the knowledge base mid-call. Kasuwa **integrates** it (see K12). |
| WFM (M11, WFM part) | P1 "WFM-lite" to be built | **Built and in production.** Kasuwa consumes WFM data (schedules, adherence, aux codes) and pushes agent-state events to it. We do not rebuild WFM. |
| Twenty's role | "Architecture reference for a metadata engine" | Twenty is now the **feature-parity baseline** for the CRM platform, and we study it clean-room style (§0). |
| Twenty pricing | $9/user Cloud Pro | Twenty also sells metered credits (AI, workflows, call recording, campaigns), paid marketplace apps, and Enterprise entitlements (SSO, RLS, record sharing, audit logs, validation rules, custom domain). |

**Integration principle for Built systems.** The CRM is the system of record for **contacts, accounts, programmes, consent and dispositions**. The dialler is the system of record for **call legs, pacing and media**. WFM is the system of record for **schedules and adherence**. They exchange events over the shared event bus (Redpanda/Kafka is already in the dialler). They share one identity provider and one tenant/programme directory.

---

## 3. Architecture: Twenty's choices vs Kasuwa's

| Concern | Twenty does | Kasuwa decision | Why |
|---|---|---|---|
| **Tenancy** | One Postgres schema per workspace. Metadata lives in a shared `core` schema. No sub-tenancy. | **Tenant → Business Unit → Client Programme → Campaign/Queue → Team → Agent**, enforced with **Postgres RLS** (row-level security) on `tenant_id` and `programme_id`. Pooled, Bridge and Silo tiers as in kasuwa-main.md §2.11. | BPO clients (banks, telcos) need isolation that is *provable at the database*. Twenty enforces row-level access with app-layer `WHERE` clauses, so one query-builder bug becomes a cross-client leak. |
| **Custom fields storage** | Real DDL. Each custom field becomes real columns, each select becomes a Postgres enum, and tables are rebuilt to get around Postgres's 1,600-column limit. | **Hybrid.** Pooled tier: typed `jsonb` columns plus generated expression indexes for "filterable" fields. Bridge/Silo tiers: real columns, like Twenty. One metadata API covers both. | Real DDL per tenant does not scale to thousands of SME tenants in one schema. Real columns win for big tenants. |
| **Metadata sync** | Every config item is a "syncable entity" with a stable `universalIdentifier`. Changes run as diff → validate → migrate, with in-memory "flat" caches and Redis invalidation. | **Adopt the pattern.** Every config artefact (object, field, view, layout, flow, role, script, disposition tree, QA form) gets a stable universal ID and goes through one diff-and-apply pipeline. | This makes sandbox → production deployment, the app manifests and the Zoho/Salesforce importers the same mechanism. |
| **API** | Per-workspace generated GraphQL (Yoga) plus REST plus per-workspace OpenAPI. Realtime is SSE (server-sent events) over Redis pub/sub. Relay cursors with a 200-record cap. **No idempotency keys.** | Same shape, plus **`Idempotency-Key` on every POST**, ETag/If-Match, and a `/composite` transactional endpoint. WebSockets for the inbox and wallboards (high fan-out, two-way); SSE for record updates. | Payments, e-invoicing and WhatsApp sends must never double-fire. |
| **Workflow runtime** | Its own state machine on BullMQ with per-workspace fairness. Re-enqueues every 20 steps. Recovers stale runs after 1 hour. | Start the same way (BullMQ plus persisted run state). Plan for **Temporal** once approvals, SLA timers and long waits arrive. | SLA escalations and multi-day approvals are first-class for us. In Twenty they are not. |
| **Search** | Postgres `tsvector` per object, ILIKE fallback, no semantic search. | Postgres FTS at MVP, then **OpenSearch** (per-tenant aliases, programme filters) and **pgvector** for KB and RAG (retrieval for AI answers). The dialler already runs pgvector. | Global search across millions of call and message records per tenant. |
| **Analytics** | ClickHouse as the event and audit sink. Dashboards query Postgres per object. | **ClickHouse for interactions** (calls, messages, agent states, SLA events), already built in the dialler, plus Postgres for CRM reports. | Wallboards under 3 seconds and per-programme SLA reports. |
| **Logic functions** | Node on AWS Lambda or a local child process. The Python code interpreter runs on E2B. | Sandboxed TypeScript in isolated V8 isolates (`isolated-vm`) for flow code steps. Lambda-style drivers for app functions. | Must run in local African cells where Lambda does not exist. |
| **Frontend** | React 19, Vite, Jotai, Apollo, Linaria. Design tokens in Display P3. Custom row virtualisation. | Next.js (App Router) plus React, TanStack Query, Tailwind, Radix/shadcn (per kasuwa-main.md §3.2). **Optionally adopt the MIT `twenty-ui` primitives** (with licence notice). | Low-bandwidth targets: under 300 KB of critical JS, usable at 256 kbps. |
| **i18n** | Lingui with PO catalogs, Crowdin, 34 locales, RTL. Per-user locale only. | Same approach, plus **per-tenant default locale** and the African locale set (pcm, ha, yo, ig, sw, fr, pt, ar, zu, af). | Twenty ships none of the Nigerian languages. |
| **Infra** | Docker, Helm, k8s, Terraform, Podman. OpenTelemetry metrics only (no tracing). | Kubernetes, Argo CD, Terraform, **full OpenTelemetry traces** tagged with tenant, programme and cell. | Per-tenant SLOs (service-level objectives) and BPO client reporting. |

---

## 4. Master feature catalogue

Modules K1–K28. K1–K23 follow kasuwa-main.md's M1–M23. K24–K28 are new modules that come from Twenty or from the BPO scope.

### K1. Platform, tenancy and white-label

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Workspace/tenant provisioning, self-signup | ✅ | P0 | |
| One user in many tenants, with a tenant switcher | ✅ | P0 | |
| Workspace discoverability (public / members-and-invitees / hidden) | ✅ | P1 | |
| Subdomain per tenant | ✅ | P0 | |
| Custom domain with automatic TLS | 🔒 | P0 | Twenty uses Cloudflare Custom Hostnames. |
| Approved email domains (auto-join) | ✅ | P0 | |
| Invitations (role-scoped, expiring, public invite link) | ✅ | P0 | |
| Workspace suspension and activation states | ✅ | P0 | |
| Instance admin panel (tenants, users, feature flags, config variables, queue jobs, health, maintenance mode) | ✅ | P0 | Ours is a **global control plane** across cells. |
| Feature flags per tenant, plus a user "lab" for opt-in features | ✅ | P0 | |
| Allowed iframe-embedding origins | ✅ | P1 | |
| **Hierarchy: Tenant → BU → Programme → Campaign → Team** | ❌ | P0 | Core BPO requirement. |
| **DB-enforced programme isolation (Postgres RLS) and CI isolation test suite** | ❌ | P0 | Twenty enforces permissions in the app layer only. |
| **Region per tenant (ZA pooled, Lagos cell, Kenya cell); Pooled/Bridge/Silo tiers** | ❌ | P0 / P1 | |
| White-label: logo, colours, sender domains, portal branding, hide Kasuwa branding | ◐ | P0 | Twenty: logo only. |
| Sandboxes (config copy, masked data) and config deployment between environments | ❌ | P1 | Built on the universal-ID metadata sync (§3). |
| Reseller/partner tenancy | ◐ (partner codes only) | P2 | |
| Tenant data export (ZIP of CSV files plus manifest) | ✅ | P0 | |
| Trash with configurable retention (default 14 days) | ✅ | P0 | kasuwa-main.md said 30 days. Make it configurable. |

### K2. Security and identity

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Email and password | ✅ | P0 | Twenty uses bcrypt with an 8–50 character rule only. **Beat:** argon2id, plus complexity, history and expiry policies. |
| Google and Microsoft sign-in | ✅ | P0 | Per-tenant toggle plus "bypass" flags. |
| SAML 2.0 and OIDC SSO, multiple identity providers, SAML metadata import, SSO-bypass permission | 🔒 | P0 | Design from SAML and OIDC specs, not from Twenty. |
| TOTP 2FA, backup codes, admin recovery codes, enforce per tenant | ✅ | P0 | |
| **WebAuthn / passkeys** | ❌ | P0 | |
| **SMS OTP fallback** (rate-limited) | ❌ | P0 | Feature phones and shared devices. |
| Magic link | ◐ (stub) | P2 | |
| Server-side sessions: list and revoke, device, IP and geo, idle and absolute timeouts | ✅ | P0 | **Beat:** per-tenant session policies (Twenty has instance-wide settings only). |
| **IP allowlists** | ❌ | P0 | Twenty advertises this but has not built it. |
| **SCIM provisioning** | ❌ | P1 | Twenty advertises this but has not built it. |
| Captcha (reCAPTCHA, Turnstile) | ✅ | P0 | |
| Email verification | ✅ | P0 | |
| Impersonation, two levels, audit-logged | ✅ | P0 | Must also respect programme scope. |
| API keys with role, expiry and revocation | ✅ | P0 | |
| OAuth 2.0 authorization server (PKCE, discovery, dynamic client registration) for apps and MCP clients | ✅ | P1 | |
| Asymmetric JWT signing (ES256), keys in DB | ✅ | P0 | |
| Daily signing-key rotation | 🔒 | P1 | |
| Secrets encryption (AES-256-GCM, key rotation) | ✅ | P0 | |
| **Field-level encryption of sensitive custom fields, with blind indexes** | ❌ | P1 | Admin marks a field "encrypted". (NIN/BVN are not required: Kasuwa is not a financial app.) |
| **Per-tenant keys and BYOK (bring your own key) for Silo tenants** | ❌ | P1 | |
| SSRF-safe outbound HTTP client | ✅ | P0 | |
| **Delegated admin** | ❌ | P1 | |
| **Anomaly alerts (mass export, off-hours access)** | ❌ | P2 | |
| **Failed-login logging and lockout** | ❌ | P0 | Twenty logs successful sign-ins only. |

### K3. Permissions and sharing

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Roles with global CRUD defaults, default role per tenant | ✅ | P0 | |
| Role targets: users, AI agents, API keys, apps, webhooks | ✅ | P0 | Strong idea. Every actor, human or machine, holds a role. |
| Object-level permissions (read, create, update, soft-delete, destroy) | ✅ | P0 | |
| Field-level permissions (read and update), stripped from payloads, webhooks and timeline | ✅ | P0 | |
| System permission flags (27 in Twenty: settings areas, import/export, AI tools, impersonation…) | ✅ | P0 | Add ours: recording playback, recording download, barge/whisper, script publish, disposition edit, QA dispute review, payment-link creation, e-invoice issue. |
| Row-level rules: AND/OR predicate trees, with values that reference the current user ("owner = me", "region = my region") | 🔒 | P0 | **Beat:** compile to **Postgres RLS policies**, not app-layer filters. |
| Record sharing (member, role or everyone; none/read/read-write/full; reason recorded) | 🔒 | P1 | |
| Private records (creator-only) | 🔒 | P1 | |
| Related-record access paths (access a company → access its people, up to 3 hops) | 🔒 | P1 | |
| Channel visibility (metadata only / subject / everything) per email or calendar channel | ✅ | P0 | Extend to WhatsApp numbers and call recordings. |
| Per-member "individual role" overrides; runtime-limiting role for agents and API keys | ✅ | P1 | |
| **Role hierarchy (managers see their reports' records)** | ❌ | P0 | |
| **Teams and team-based sharing** | ❌ | P0 | |
| **Programme membership as a security boundary** | ❌ | P0 | Enforced at the DB, API and search layers. |
| **Territories** (see K5) | ❌ | P1 | |
| **Permission sets** (additive bundles on top of a role, Salesforce-style) | ❌ | P1 | Twenty: one main role per user. |

### K4. Data model, metadata and customisation

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Standard objects: company/account, person/contact, opportunity/deal, note, task, attachment, timeline activity, dashboard | ✅ | P0 | |
| **Kasuwa standard objects:** lead (separate from contact, with conversion), product, price book, quote, order, invoice, payment, ticket, conversation, message, call, recording, campaign, script, disposition, QA evaluation, programme, consent record | ❌ | P0 / P1 | |
| Runtime custom objects and custom fields | ✅ | P0 | |
| Field types: text, number (int/float/bigint, decimals, percent), numeric, boolean, date, datetime, select, multi-select, rating, currency, address, emails, phones, links, full name, actor, rich text, files, array, raw JSON, UUID, relation, polymorphic (morph) relation | ✅ | P0 | |
| **Extra field types:** Nigerian state/LGA address, landmark address, E.164 phone with network detection (MTN/Airtel/Glo/9mobile), geolocation, signature, duration, auto-number | ❌ | P0 / P1 | NIN/BVN fields are **not** required (not a financial app). |
| Many-to-many relations | ◐ (needs a junction object) | P0 | **Beat:** native n-n field that creates the junction table automatically. |
| Formula fields: expression language compiled to SQL; query-time or stored; lookups across relations | ✅ | P0 | Add `CURRENCYCONVERT` (dated FX), `BUSINESSHOURS`, and `TEXT`/`CASE` parity with Zoho and Salesforce. |
| Rollup fields (count/sum/avg/min/max over children) | ✅ (stored only) | P0 | |
| Validation rules (expression; can compare previous vs new values) | 🔒 | P0 | Design from Salesforce validation-rule docs. |
| **Record types** (layouts and picklists per type) | ❌ | P1 | |
| Unique constraints, defaults, required fields, indexes UI | ✅ | P0 | |
| Duplicate criteria per object, find-duplicates API, merge UI with field priority | ✅ | P0 | **Beat:** fuzzy matching (phonetic names, normalised Nigerian phone numbers) and dedup-on-create warnings. |
| Record position (manual ordering) | ✅ | P0 | |
| Metadata translations (object, field, view and layout labels per locale; tenant overrides) | ✅ | P0 | Also translate select-option labels, which Twenty omits. |
| Universal IDs on all config, plus manifest-based install and sync | ✅ | P0 | See §3. |
| Large-table rebuild (column-limit workaround) | ✅ | P1 | Silo/Bridge tiers only. |
| Address autocomplete (Google Places) | ✅ | P1 | Add landmark entry and state/LGA pickers. |

### K5. Sales: pipeline, forecasting, territories

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Opportunities with stage select field, Kanban with per-column aggregate | ✅ | P0 | |
| Multiple pipelines per object | ◐ (multiple select fields or views) | P0 | First-class pipeline entity with probability per stage. |
| **Blueprint-style stage gating:** allowed transitions; required fields, attachments and checklist per transition; time limits; guided UI showing only valid next steps; enforced in the API too | ❌ (only 🔒 validation expressions) | P0 | Key Zoho feature our users rely on (US-5). |
| **Deal rotting alerts** | ❌ | P0 | |
| Lead object, lead conversion, lead assignment rules (round-robin, load-balanced, territory, skill) | ◐ (workflow PICK_RECORD does round-robin/load-balance) | P0 | |
| **Forecasting** (categories, quotas, rollups by hierarchy and territory) | ❌ | P1 | |
| **Territory models with rules** | ❌ | P1 | |
| Win/loss reasons, competitors, contact roles | ◐ (custom fields) | P1 | |
| Revenue splits, guided selling, deal rooms | ❌ | P2 | |
| "Last contact" computed fields (last inbound/outbound email or meeting) | ✅ (MIT app) | P0 | Extend to calls, WhatsApp and SMS. |

### K6. Products, quotes, CPQ, invoicing, payments

Twenty has **none** of this module (❌ for every row).

| Feature | Kasuwa |
|---|---|
| Product catalogue, variants, price books per currency and segment | P0 |
| Quotes with PDF templates and discount approvals | P0 |
| Payment links (Paystack, Flutterwave) with webhook reconciliation | P0 |
| **FX: dated rates table and rate-lock on quotes** (Twenty stores a currency code but has no conversion) | P0 / P1 |
| Sales orders, invoices, VAT 7.5% and multi-tax, WHT (withholding tax) | P1 |
| NRS MBS e-invoicing (B2B real-time clearance, B2C 24-hour reporting, IRN and QR code) | P1 |
| Recurring billing; M-Pesa, MTN MoMo, Monnify; Remita for B2G (business-to-government) | P1 / P2 |
| Full CPQ (bundles, configuration rules), native e-signature | P2 |

### K7. Activities, notes, tasks, calendar

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Notes with rich text (tiptap: slash commands, images, files), polymorphic links to records | ✅ | P0 | |
| @mentions of records and people | ✅ | P0 | **Beat:** notify people who are mentioned (Twenty does not). |
| Tasks: status, assignee, due date, multi-record links | ✅ | P0 | |
| **Task reminders and due-date notifications** | ❌ | P0 | |
| Attachments with a document viewer, video preview, local or S3 storage | ✅ | P0 | Add **resumable uploads** and image compression (low bandwidth). |
| Timeline: extensible activity types, field diffs, restricted fields hidden | ✅ | P0 | Add calls, WhatsApp, SMS, tickets, payments, dispositions and QA. |
| Calendar sync with Google, Microsoft and CalDAV; push webhooks; create events from CRM (attendees, conferencing, recurrence) | ✅ | P0 | |
| Auto-create contacts from calendar participants (policy setting) | ✅ | P1 | |
| **Booking pages / meeting scheduler with WhatsApp confirmation** | ❌ | P0 | |
| **Field check-in with geolocation, offline capture** | ❌ | P1 | |
| Call/meeting recording of video meetings (Recall.ai bots; Meet, Teams, Fathom, Fireflies and Granola importers; transcripts and AI summaries) | ✅ (MIT apps) | P2 | Lower priority for us. The phone recording in K12 matters more. |
| Desktop meeting companion (Electron) | ◐ (macOS dev build) | P2 / skip | |

### K8. Email

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Gmail API, Microsoft Graph and IMAP/SMTP connected accounts; push sync; folder selection; aliases | ✅ | P0 | |
| Threading, quoted-history stripping, manual thread → record linking | ✅ | P0 | |
| Composer: to/cc/bcc, from-alias, drafts, attachments, inline images | ✅ | P0 | |
| Import filters (personal email, group email, bulk mail, spam) | ✅ | P0 | |
| Blocklist (user or tenant scope; cleans up already-imported mail) | ✅ | P0 | |
| Auto-create contacts and companies from email participants; participant matching and rematch | ✅ | P0 | |
| Shared inboxes ("email groups": team address → inbound domain) | ✅ (🔒 on self-hosted SES) | P0 | In Kasuwa these route into the **omnichannel inbox** (K9) with queues and SLAs. |
| Custom sending domains (DKIM, MAIL FROM, DMARC, verification cron) | ✅ | P0 | |
| Bounce and complaint feedback → suppression list | ✅ | P0 | |
| **1:1 email templates with merge fields, and snippets** | ❌ | P0 | |
| **Open and click tracking on 1:1 emails** | ❌ (campaigns only) | P1 | |
| **Write-back of read and archive state to the mailbox** | ❌ | P1 | |
| **Multichannel sequences** (email → WhatsApp template → call task → SMS; reply detection; throttling; quiet hours) | ❌ | P1 | |
| Send-time optimisation | ❌ | P2 | |

### K9. Omnichannel inbox (Kasuwa core)

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Messaging-provider abstraction (send, ingest, threading, dedup, mark-read, chat- or email-style) | ✅ (app SPI) | P0 | Our `ChannelProvider` interface (kasuwa-main.md §3.7) covers the same ground plus capabilities, costs and templates. |
| **WhatsApp Business Cloud API:** embedded signup, multiple numbers, template sync and categories, 24-hour window, interactive buttons and lists, media, cost estimator per country, quality rating | ❌ (only a personal-WhatsApp Unipile app) | P0 | |
| **SMS two-way** (Africa's Talking, Termii, Infobip, Twilio); sender IDs; DND vs transactional route; least-cost routing | ❌ (an enum value only) | P0 | |
| **Web chat widget** | ❌ | P0 | |
| **Unified threading per contact across channels** | ◐ (email only) | P0 | |
| **Routing: queues, skills (language, product, programme), capacity units, push or pull assignment** | ❌ | P0 | |
| **SLA timers on conversations, escalations** | ❌ | P0 | |
| Triage UI: open, snoozed, done; preset filters (mine, unassigned, mentions); bulk actions; keyboard triage; split view | ✅ (internal AI/team-chat inbox only) | P0 | Apply the same UX to *customer* conversations. |
| Canned responses, internal notes, transfer, collision detection | ❌ | P0 | |
| Messenger, Instagram DM, Telegram, TikTok | ❌ (Telegram exists only as an AI-bot app) | P1 | |
| **USSD session builder** (menus → CRM actions) | ❌ | P1 | |
| No-code chatbot builder plus Claude-powered bot | ❌ | P1 | |
| LinkedIn DM sync | ✅ (Unipile app) | P2 | |
| Internal team chat channels (Slack-like, with role-based access, humans and AI agents together) | ✅ | P2 | Nice to have. Slack/Teams integration first. |

### K10. Ticketing, knowledge base, self-service

Twenty has **none** of this module. Its "help-center" app only searches Twenty's own docs.

| Feature | Kasuwa |
|---|---|
| Tickets: status, priority, SLA policies with business hours and Nigerian public holidays, escalations, macros | P0 |
| CSAT surveys over WhatsApp and SMS | P0 |
| Knowledge base: multilingual, versioned, with approval | P1 |
| Customer portal, community Q&A | P1 |
| AI answer bot with RAG over the KB | P1 |
| Field service (work orders, technicians) | P2 |

### K11. Marketing and campaigns

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Static lists (message list and members) | ✅ | P0 | |
| Bulk email campaigns: scheduling, per-recipient delivery state, sent/delivered/bounce/complaint/open/click counters | ✅ | P1 | |
| Open and click tracking, bot-open classification, short links | ✅ (🔒 tracking content service) | P1 | |
| Unsubscribe topics and preference page, List-Unsubscribe header | ✅ | P0 | Extend to **WhatsApp and SMS opt-out keywords** (STOP, "Comot"…) applied within 60 seconds. |
| AI tools to draft, preview and send campaigns | ✅ | P1 | |
| **WhatsApp and SMS broadcasts** with pre-send cost estimate in tenant currency | ❌ | P1 | |
| **Dynamic segments (rule builder) excluding non-consented and DND contacts** | ◐ (saved view filters) | P1 | |
| **Quiet-hours enforcement per country** (8am–8pm) | ❌ | P1 | |
| Journeys and nurture flows | ◐ (workflows with delays) | P1 | |
| Forms, landing pages, UTM attribution, lead scoring rules | ❌ | P1 | |
| A/B tests, events, social publishing, web tracking | ❌ | P2 | |

### K12. Telephony and contact centre — **Built (dialler in UAT)**

Twenty has **no** telephony at all (zero hits for softphone, dialler or click-to-call).

| Feature | Status | Kasuwa work remaining |
|---|---|---|
| WebRTC softphone, agent console, inbound number → campaign routing, transfers, recording with automated notice, outbound route switching | **Built** | Embed the console in Kasuwa's agent workspace with a shared session and a single sign-on. |
| Preview and progressive (1:1) dialling, campaigns, dispositions, wrap-up | **Built** (verify modes against `Dialler/docs/HANDOFF.md`) | Disposition trees and campaign lists come from the CRM per programme. Write outcomes back to contact, deal and ticket records. |
| Real-time transcription and AI assist that reads the knowledge base mid-call | **Built** (pilot) | Point the RAG at the Kasuwa KB (K10), filtered by programme and locale. |
| Real-time cross-lingual translation | **Built** (gateway; out of scope for the first pilot) | Kasuwa differentiator. Expose it per programme. |
| ClickHouse interaction analytics | **Built** | Becomes Kasuwa's interaction warehouse (K16). |
| Screen-pop in ≤1.5 s with contact, last 5 interactions, open tickets and programme script (US-1) | Integration | P0 |
| DND/consent suppression and calling-hours enforcement at dial time | Integration | P0. Consent lives in the CRM (K19); the dialler queries it. |
| Predictive dialling with abandon cap, AMD (answering-machine detection), callback scheduling, whisper/barge/monitor | Verify in dialler | P1 |
| PCI DTMF masking (no card numbers in audio, transcript or logs) | Verify / integrate partner | P0 |
| Recording retention per programme, legal hold, watermarked and audit-logged playback | Integration | P0 |
| Visual IVR builder | Verify in dialler | P0 |
| Speech analytics, voice bots | — | P2 |

### K13. Agent scripting and dispositions

Twenty has **none** of this module.

| Feature | Kasuwa |
|---|---|
| Visual script builder with branching and variables | P0 |
| Embedded forms in scripts that write to CRM fields | P0 |
| Mandatory compliance statements | P0 |
| Disposition trees per programme | P0 |
| Script versions and A/B testing | P1 |
| AI-suggested next line | P1 |

*Twenty's workflow FORM step is a useful reference for how embedded forms behave.*

### K14. Supervisor, QA and WFM

| Feature | Twenty | Kasuwa |
|---|---|---|
| Real-time wallboard per programme (calls waiting, ASA, AHT, SLA %, abandon %, agent states) | ❌ | P0 (data from the dialler's ClickHouse) |
| QA scorecards (weighted, auto-fail), sampling, calibration, coaching, disputes | ❌ | P1 |
| AI auto-scoring of 100% of interactions | ❌ | P1 |
| WFM: schedules, aux/break codes, adherence, forecasting, Erlang C staffing calculator | ❌ | **Built (production)**. Integrate: agent-state events → WFM; schedules and adherence → wallboards and the client portal. |
| Gamification: leaderboards, targets, badges, contests | ❌ | P2 |

### K15. Workflow and automation

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Triggers: record created/updated/deleted/upserted (with field and record filters) | ✅ | P0 | |
| Triggers: manual (global, single record, bulk; pinned in command menu), cron, inbound webhook (optional API-key auth) | ✅ | P0 | |
| **Triggers: inbound message, call ended/dispositioned, SLA breached, payment received, form submitted, date-relative ("3 days before renewal")** | ❌ | P0 / P1 | |
| Actions: create/update/delete/upsert/find records | ✅ | P0 | |
| Action: pick record (random, round-robin, load-balanced) | ✅ | P0 | |
| Actions: send email, draft email, create calendar event | ✅ | P0 | |
| **Actions: send WhatsApp template, send SMS, start dialler campaign, create ticket, send payment link, issue e-invoice** | ❌ | P0 / P1 | |
| Actions: HTTP request, code (TypeScript), logic function, MCP tool | ✅ | P1 | |
| Actions: AI agent (structured output), classify (LLM-driven branching) | ✅ | P1 | |
| Flow control: filter, if/else, iterator (max 10k), delay (duration or date), wait-for-event with timeout | ✅ | P0 | |
| Human input: form step that pauses the run; chat message with an approve/edit/reject tool call | ✅ | P0 | |
| **Approval processes:** multi-step, serial or parallel, delegate, escalate on timeout, approve via WhatsApp buttons | ❌ | P0 | |
| **Blueprint (synchronous transition enforcement in the write path)** | ❌ | P0 | Also listed in K5. |
| Versioning: draft, active, deactivated, archived; edit lock; duplicate | ✅ | P0 | |
| Run history, step logs, insights, stop/retry, per-step retry with backoff, continue-on-failure | ✅ | P0 | |
| Visual canvas builder with variable picker and code editor | ✅ | P0 | |
| AI builds workflows from natural language (about 18 workflow tools) | ✅ | P1 | |
| Per-tenant fairness and rate limits; objects blocked from automation | ✅ | P0 | |
| **Cross-workflow loop detection** (A triggers B triggers A) | ❌ | P0 | Twenty relies on rate limits only. |
| Sub-flows, cross-module orchestration (CommandCenter-style) | ❌ | P1 | |
| Process mining and flow analytics | ❌ | P2 | |

### K16. Views, reporting, dashboards

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| View types: table, Kanban, calendar (day/week/month), list, inbox | ✅ | P0 | |
| **Map view, route planning (field sales)** | ❌ | P2 | |
| Saved views: fields, field groups, filters (nested AND/OR), sorts, group-by (as tabs), compact mode, filters in the URL | ✅ | P0 | |
| View visibility: private or shared with the workspace | ✅ | P0 | **Beat:** share with roles, teams or programmes. |
| Inline edit, bulk update, bulk delete/restore/export, favourites | ✅ | P0 | |
| Table footer aggregates (sum, avg, min, max, count, unique, empty %, …) | ✅ | P0 | |
| Virtualised tables, optimistic updates, realtime refresh over SSE | ✅ | P0 | |
| Dashboards: KPI number, bar (stacked/grouped, cumulative), line, pie, record table, rich text, iframe; date granularity incl. day-of-week | ✅ | P0 | |
| **Report builder: tabular, summary, matrix/pivot, joined (cross-object)** | ❌ | P0 / P1 | |
| **Funnel, cohort, gauge, heatmap charts** | ❌ | P1 | |
| **Dashboard-wide filters** | ❌ | P1 | |
| **Scheduled delivery of reports and dashboards (email, WhatsApp PDF)** | ❌ | P0 | |
| **Per-programme SLA reports; embedded analytics in the client portal** | ❌ | P0 / P2 | |
| Export to CSV (client-side and async server job with progress) | ✅ | P0 | Add **XLSX and PDF**. |
| Warehouse sync (BigQuery, Snowflake, Postgres) | ❌ | P1 | |
| Natural-language queries (Claude) | ◐ (AI chat can query data) | P1 | |

### K17. Page layouts and UX shell

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Configurable record page: tabs, grid/vertical/canvas layouts, drag-resize widgets | ✅ | P0 | This is the Canvas-equivalent from kasuwa-main.md. |
| Widget types: fields, rich text, timeline, tasks, notes, files, emails, email thread, calendar, related-record table, chart, iframe, app component, workflow, call recording summary/transcript, campaign, AI chat | ✅ | P0 | Add: conversation, call history, tickets, payments/invoices, QA, script panel. |
| Conditional widget display (expression) | ✅ | P0 | |
| **Per-role / per-programme / per-record-type layouts** | ❌ | P1 | |
| In-app layout customisation mode | ✅ | P0 | |
| Command menu (Cmd+K): search, contextual record commands, global commands, app-registered commands | ✅ | P0 | |
| Keyboard shortcuts with help overlay | ✅ | P0 | |
| Side panel with page routing (record, create form, AI, compose, share, merge…) | ✅ | P0 | |
| Configurable navigation menu (folders, views, links, records, dashboards, agents) | ✅ | P0 | |
| Custom settings pages from apps | ✅ | P2 | |
| Light, dark and system themes; UI scale | ✅ | P0 | |
| Mobile web (single 768px breakpoint) | ◐ | P0 | **Beat:** low-bandwidth mode, under 150 KB home screen on repeat visits (US-8). |
| Accessibility | ◐ (no automated a11y checks) | P0 | WCAG 2.2 AA with axe in CI. |

### K18. AI layer ("Kasuwa Intelligence")

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Multi-provider LLM gateway with model catalogue, costs and tiers | ✅ (10 provider SDKs) | P0 | Claude first. Keep the gateway provider-agnostic. |
| Data-residency / data-policy filter on models | ✅ | P0 | Required for the NDPA cross-border rules. |
| PII redaction before LLM calls (card numbers/PAN, phone numbers, emails, fields marked sensitive) | ❌ | P0 | |
| AI chat assistant (streaming, tool calls, thinking steps, dictation, attachments, sharing, threads) | ✅ | P1 | |
| Agents: prompt, model, structured output, **their own RBAC role**, triggers (record event, cron), throttles, self-loop guard | ✅ | P1 | |
| Agent pausing tools: ask a question, request a form, propose a tool call, wait | ✅ | P1 | |
| Human approval of AI writes and email sends | ✅ | P0 | |
| Skills (markdown playbooks: deal review, meeting prep, CRM hygiene, enrich…) | ✅ | P1 | Add BPO skills: QA review, collections call prep, programme health. |
| Tool registry with lazy loading (catalogue, learn, execute, load skill) | ✅ | P1 | |
| MCP server (records, metadata, workflows; OAuth) | ✅ | P1 | |
| MCP client (connect external MCP servers) | ✅ | P2 | |
| Python code interpreter (docx, xlsx, pdf, pptx generation) | ✅ (E2B) | P2 | |
| AI-generated UI widgets | ✅ | P2 | |
| Credit metering (tokens → credits; per-user and per-workspace caps) | ✅ | P0 | Price credits in **NGN, KES, GHS and ZAR**. |
| **Call and conversation summaries; reply drafting in Pidgin, Hausa, Yoruba, Igbo, Swahili and French** | ◐ (meeting summaries only) | P0 | |
| **Real-time agent assist** (transcript → intent → KB → suggestions) | ❌ | **Built** (dialler pilot) | |
| **Auto-QA against scorecards** | ❌ | P1 | |
| **Lead and deal scoring with explanations; next-best-action** | ❌ | P1 | |
| **Autonomous service agents on WhatsApp with handoff to a human, priced per resolution** | ❌ | P2 | |
| AI field type ("smart field") | ❌ | P2 | |
| Golden-set evaluations per language | ◐ (has an evaluation framework) | P1 | |

### K19. Compliance and privacy (Africa)

Twenty has **none** of this module except a DPA generator, which is EU/US-oriented.

| Feature | Kasuwa |
|---|---|
| DPA (data processing agreement) generator: versioned, click-through or signed, sub-processor list | P0. **Beat:** NDPA, POPIA and Kenya DPA templates. |
| Consent ledger: purpose, channel, lawful basis, evidence | P0 |
| DND / NCC 2442 suppression; quiet hours | P0 |
| POPIA s.69 consent mode (South Africa direct-marketing rules) | P1 |
| DSAR workflows (data subject access and erasure requests) | P1 |
| Retention policies with purge certificates | P0 |
| Legal hold | P0 |
| Cross-border transfer register | P1 |
| DPIA templates (data protection impact assessments) | P1 |
| DCPMI registration helper | P1 |
| PCI scope minimisation | P0 |

### K20. Mobile and offline

| Feature | Twenty | Kasuwa |
|---|---|---|
| Installable PWA | ◐ (manifest; the service worker only does push) | P0 with real offline: IndexedDB cache, queued writes, background sync |
| Native iOS/Android with offline sync, mobile dialler, check-in, card scan, push | ❌ | P1 (Expo) |

### K21. Integrations, API and apps platform

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Per-tenant GraphQL, REST and OpenAPI; batch, duplicates, merge, group-by endpoints | ✅ | P0 | |
| Outbound webhooks (wildcard events, HMAC-SHA256 with timestamp and nonce, 3 retries) | ✅ | P0 | **Beat:** exponential backoff, dead-letter queue, replay UI. |
| Inbound HTTP routes for apps and functions | ✅ | P1 | |
| Rate limiting (Redis token buckets) | ✅ | P0 | |
| **Idempotency keys** | ❌ | P0 | |
| Apps platform: TypeScript manifest (objects, fields, views, layouts, functions, agents, skills, roles, front components, messaging providers, MCP servers); CLI with dev, build and apply; install/upgrade/uninstall jobs; health checks; app variables and secrets | ✅ (SDK is MIT) | P2 | kasuwa-main.md M15 P2. Reuse the MIT SDK *concepts*; write our own. |
| Sandboxed front components (iframe → Web Worker → remote DOM, allow-listed components) | ✅ | P2 | |
| Marketplace with paid and metered apps | ✅ | P2 | |
| Zapier (record triggers; create/update/delete action) | ✅ | P1 | Add Make. |
| Slack and Teams assistant plus notifications | ✅ (MIT apps) | P1 | |
| Enrichment (People Data Labs), web search (Exa) | ✅ (MIT apps) | P2 | Add CAC (Corporate Affairs Commission) registry lookups. |
| **Zoho and Salesforce importers** (objects, fields, records, attachments, Blueprint → stages diff) | ❌ | P0 | Migration wedge (US-5). |
| **Paystack, Flutterwave, Monnify, M-Pesa, MoMo; Zoho Books, QuickBooks, Sage** | ❌ | P0 / P1 | |
| Identity/KYC checks (Smile ID, Youverify, Dojah) | ❌ | P2 (optional app) | Not core: Kasuwa is not a financial app. |

### K22. Data management

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| CSV/XLSX import: sheet and header selection, column matching, validation, upsert on unique fields | ✅ (client-side) | P0 | **Beat:** server-side import jobs for millions of rows, saved mapping templates, resumable. |
| Mass update, mass delete/restore, merge | ✅ | P0 | |
| Trash and restore with retention | ✅ | P0 | |
| Import and export permission flags | ✅ | P0 | |
| **Export approval and watermarking for large exports** | ❌ | P1 | |
| **Data quality scores; scheduled backup export** | ❌ | P1 | |

### K23. Billing and subscription (Kasuwa's own)

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Plans, seats auto-synced to members, soft or hard seat caps | 🔒 (Stripe) | P0 | |
| Metered credits (AI, workflow runs, code, search, campaigns, API, storage, record writes); rollover; top-ups; grants | 🔒 | P0 | Add WhatsApp, SMS, voice minutes and USSD sessions at carrier cost plus margin. |
| Usage-limit framework (speed, quota or stock; per tenant, user, key, app, agent or flow; Redis counters) | ✅ (mostly AGPL) | P0 | |
| Trials with reminders | 🔒 | P0 | |
| Admin "billing arrangements" (committed seats, discounts, credit grants, refunds) | 🔒 | P1 | |
| **Paystack and Flutterwave billing; NGN, GHS, KES, ZAR and XOF prices; bank transfer; MBS VAT invoices; dunning** | ❌ | P0 | |
| **BPO client usage statements per programme** (minutes, contacts, messages, outcomes) | ❌ | P0 | |

### K24. Event logs and audit (new module, split out of M2)

| Feature | Twenty | Kasuwa | Notes |
|---|---|---|---|
| Workspace events (sign-in, impersonation, domain changes, exports…), object events, page views, usage events, app logs → ClickHouse | 🔒 | P0 | |
| Live log stream and filtering UI | 🔒 | P0 | |
| Retention per tenant (1–1,095 days) | 🔒 | P0 | |
| Field change history in the timeline, with per-field opt-out | ✅ | P0 | |
| **Hash-chained, append-only audit; WORM export** (write-once storage) | ❌ | P1 | |
| **Logging of sensitive-field views and recording playback** | ❌ | P0 | |
| **Audit export** | ❌ | P0 | |

### K25. Client portal (BPO)

Twenty has **none** of this module (no external-user portal).

| Feature | Kasuwa |
|---|---|
| Stakeholder login (SSO or MFA) scoped to their programme(s) | P0 |
| Live SLA dashboard | P0 |
| Reports | P0 |
| Ticket view | P0 |
| Permissioned, watermarked recording playback | P1 |
| QA results | P1 |
| Usage and invoice statements | P1 |
| Script approval | P1 |

### K26. Collaboration and notifications

| Feature | Twenty | Kasuwa |
|---|---|---|
| Record sharing UI | 🔒 | P1 |
| Web push (VAPID), tab-presence-aware | ✅ (AI inbox only) | P0, extended to assignments, SLA alerts, mentions and approvals |
| **Notification centre and per-user notification preferences (in-app, push, email, WhatsApp)** | ❌ | P0 |
| **Record feed, comments, @mention notifications** | ◐ | P1 |

### K27. Localisation and global

| Feature | Twenty | Kasuwa |
|---|---|---|
| UI translation via ICU/PO catalogs and Crowdin; pseudo-locale in CI; RTL | ✅ | P0 |
| 34 locales (European and Asian, plus ar, he, fa, af) | ✅ | Reuse the methodology, not the files (AGPL). |
| **pcm, ha, yo, ig, sw, zu, fr-CI/SN, pt-AO/MZ** | ❌ | P0 / P1 |
| Number, date and time formats; time zones; first day of week (per user) | ✅ | P0, plus **per-tenant defaults** |
| **Multi-currency with dated FX and a corporate currency** | ❌ | P0 |
| **Country holiday calendars (including movable Islamic holidays), business hours per programme** | ❌ | P0 |
| **Flexible naming (multiple given names, no forced surname)** | ❌ (first/last only) | P0 |

### K28. Engineering platform and developer experience

| Feature | Twenty | Kasuwa |
|---|---|---|
| Nx monorepo, cached targets, dead-code check (knip), custom lint rules | ✅ | P0 |
| Design tokens, no-hard-coded-colours lint rule, icon dictionary | ✅ | P0 |
| `CLAUDE.md` + `DESIGN.md` (design spec written for AI agents) + skills for AI coding agents | ✅ | P0. Write our own; strongly recommended. |
| Storybook with interaction tests and visual-regression screenshots | ✅ | P0 |
| Integration tests with DB reset; cross-version upgrade test | ✅ | P0 |
| Playwright e2e | ◐ (4 specs) | P0. **Beat:** isolation suite plus e2e per user story US-1 to US-8. |
| Helm (with tests), Terraform, k8s manifests, OTel collector plus Grafana | ✅ | P0 |
| Preview environments per PR, merge queue, breaking-change detection | ✅ | P1 |
| **OpenTelemetry tracing with tenant and programme tags; per-tenant SLO dashboards; synthetic probes from Lagos, Nairobi, Accra and Johannesburg** | ❌ (metrics only) | P0 |

---

## 5. Where Kasuwa beats Twenty

These points are the core of the pitch against Twenty, and they are where engineering effort should go beyond parity:

1. **Isolation you can prove.** Programme isolation is enforced by Postgres RLS, the search layer and the storage layer, with a CI suite that fails the build on any leak. Twenty's row-level security is app-layer, commercially licensed and has no sub-tenant concept.
2. **A CRM fused with the contact centre.** The dialler (built), WFM (built), QA, scripting and wallboards share one data model with the CRM. Twenty has zero voice capability.
3. **Real WhatsApp, SMS and USSD.** Cloud API templates, the 24-hour window, cost estimation, DND-aware routing and quiet hours. Twenty's WhatsApp is a $7/month personal-account bridge through a third party.
4. **Process control Twenty lacks:** Blueprint stage gating, approval chains, SLA timers and escalations, and role hierarchy, teams and territories.
5. **Money that works in Africa:** dated FX, rate-locked quotes, Paystack/Flutterwave/MoMo, MBS e-invoicing, local-currency subscriptions.
6. **Reporting buyers expect from Zoho and Salesforce:** pivot and joined reports, scheduled delivery, funnels, programme SLA reports and client-portal analytics.
7. **The compliance suite:** NDPA/GAID, POPIA and Kenya DPA. Consent ledger, DSAR, retention, legal hold, transfer register, PCI-safe payments.
8. **Works on a bad network:** offline PWA and native app, low-bandwidth mode, resumable uploads, SMS OTP.
9. **Migration wedge:** first-class Zoho and Salesforce importers. Twenty has none.
10. **Enterprise basics included in the base product rather than as paid add-ons:** IP allowlists, SCIM, WebAuthn, field encryption, BYOK, audit export.

## 6. Twenty features we deliberately skip (or defer)

| Twenty feature | Decision | Reason |
|---|---|---|
| Desktop meeting companion (Electron) | Skip | Our users are on calls, not Zoom. Phone recording comes from the dialler. |
| Video-meeting bot integrations (Recall.ai, Fathom, Fireflies, Granola, Meet, Teams transcripts) | P2 | Useful for B2B sales tenants only. |
| Internal Slack-like team chat with agents | P2 | Integrate Slack/Teams/WhatsApp groups first. |
| AI-generated UI widgets; Python code interpreter | P2 | Nice to have, high cost and risk. |
| Public app marketplace with paid apps | P2 | Keep the manifest architecture from day one so this is cheap later. |
| Joke "Salesfarce" theme | Skip | — |

## 7. Revised build order

The dialler and WFM are done, so the critical path moves to the **CRM core and the integration seams**.

| Phase | Scope |
|---|---|
| **MVP (P0)** | **Platform:** K1 tenancy and BPO hierarchy with the RLS isolation suite, K2 security and identity, K3 permissions. **Data and UI:** K4 metadata engine, K16 views and dashboards (Twenty parity), K17 page layouts and shell. **Sales and email:** K5 pipelines with Blueprint, K7 activities, K8 email sync. **Channels and service:** K9 WhatsApp, SMS and web chat inbox with routing and SLAs, K10 tickets. **Contact centre:** K12 dialler integration (screen-pop, dispositions, consent at dial time), K13 scripts and dispositions, K14 wallboard plus the WFM feed, K25 client portal (SLA and reports). **Automation and AI:** K15 workflows with approvals, K18 summaries and drafting. **Money, compliance, ops:** K6 quotes and payment links, K19 consent and DND, K21 API with idempotency plus Zoho and Salesforce importers, K22 import and export, K23 Naira billing, K24 audit. **Delivery:** K28 engineering platform. |
| **v1 (P1)** | QA and auto-QA, predictive dialling (if not already built), invoices and MBS e-invoicing, FX rate-lock, forecasting and territories, sequences, campaigns (WhatsApp, SMS, email), KB and portal, USSD, chatbots, agents and MCP, report builder (pivot and joined), sandboxes, SCIM and BYOK, Expo mobile app. |
| **v2 (P2)** | Apps platform and marketplace, autonomous WhatsApp agents, CPQ, field service, gamification, map views, warehouse sync, reseller tenancy, video-meeting integrations. |

---

## 8. Appendix: Twenty repository map

This is where each capability lives in `../twenty`. Build agents may use it to find reference behaviour (see §0), but must skip every 🔒 area.

| Area | Location | Licence |
|---|---|---|
| Metadata engine (objects, fields, views, layouts, menus, validation, formulas) | `packages/twenty-server/src/engine/metadata-modules/*`, `workspace-manager/*` | AGPL; validation-rule, row-level and related-record-path modules 🔒 |
| ORM, per-workspace schema, migrations | `twenty-server/src/engine/twenty-orm`, `workspace-datasource` | AGPL (some migration validators 🔒) |
| GraphQL, REST, OpenAPI, MCP API | `twenty-server/src/engine/api/*`, `core-modules/open-api` | AGPL |
| Permissions (RLS, access groups, sharing, private records) | `twenty-server/src/engine/permissions/*` | 🔒 mostly |
| Auth, SSO, 2FA, sessions, JWT | `twenty-server/src/engine/core-modules/{auth,sso,two-factor-authentication,user-session,jwt}` | AGPL; SSO 🔒 |
| Billing, usage, usage limits | `core-modules/{billing,billing-webhook,usage,usage-limit,enterprise}` | 🔒 mostly |
| Event logs | `core-modules/event-logs` | 🔒 |
| Workflow engine | `twenty-server/src/modules/workflow`, `core-modules/workflow`, `twenty-shared/src/workflow` | AGPL / MIT (shared) |
| AI, agents, skills, MCP, tools | `metadata-modules/{ai,skill,mcp-server,agent-chat-channel}`, `core-modules/{tool,tool-provider,code-interpreter}` | AGPL |
| Email, calendar, campaigns | `twenty-server/src/modules/{messaging,calendar,emailing,contact-creation-manager,match-participant,blocklist}`, `core-modules/emailing-domain` | AGPL (a few 🔒) |
| Apps platform, SDK, CLI | `packages/twenty-sdk`, `twenty-client-sdk`, `twenty-cli`, `core-modules/application` | MIT (SDK/CLI) / AGPL (server) |
| Shipped apps | `packages/twenty-apps/{public,internal,examples}` | MIT |
| Frontend | `packages/twenty-front/src/modules/*` | AGPL |
| UI kit and design tokens | `packages/twenty-ui` | MIT |
| Shared types and constants | `packages/twenty-shared` | MIT |
| Infra | `packages/twenty-docker` (Dockerfile, compose, Helm, k8s, Terraform, Podman) | AGPL |
| AI-agent conventions | `CLAUDE.md`, `DESIGN.md`, `SKILLS.md`, `.claude/skills`, `packages/twenty-agent-skills` | AGPL |
