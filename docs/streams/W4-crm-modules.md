# Wave 4: CRM business modules

Waves 1–3 delivered Twenty parity: the platform, the data model, views, workflows, email, AI and apps. Wave 4 adds the CRM modules that Twenty does not have, from `kasuwa-main.md` §"feature inventory" items 1–24 and `kasuwa-feature-spec.md` K5, K6, K9–K14, K19, K25.

Ten streams run in parallel. Each one owns **new** module folders, so file collisions should be rare.

## Rules shared by every W4 stream

- **New objects** are standard objects. Register them with `registerStandardObject()` (`apps/api/src/core/metadata/standard-objects.ts`) and add a migration for the table. The generic records API, views, record page, workflows, permissions, search, import/export and AI tools then work for them automatically. Write business logic as services, write hooks (`RecordWriteHookRegistry`), outbox subscribers (`@OnKasuwaEvent`), workflow triggers and actions (S5 registries), timeline types (`registerTimelineActivityType`) and record-page widgets (`registerWidget`). Do not write a parallel CRUD stack.
- **Every tenant table** has `tenant_id`, an RLS policy, and `programme_id` where the data is programme-scoped. Add your routes to `ISOLATION_CASES`, and add one GET probe per module to `test/smoke/app-boot.test.ts`.
- **Migrations** are named `20261130HHMMSS_w4<n>_<what>.sql`, where `<n>` is your stream number. Use only your own `HHMMSS` block: `<n>0000`–`<n>9999`, e.g. W4-3 uses `20261130030000`–`20261130039999`.
- **Shared files**: only additive edits to `apps/api/src/modules/index.ts` (one import and one array entry), `packages/shared` (new sub-folders, plus new permission flags appended at the end of the list), `test/isolation/routes.ts` and the smoke test. Expect the orchestrator to hand-merge these.
- **Cross-stream dependencies** use **ports**. The table below says who owns each port. The consumer defines the injection token and the interface in its own module. Until the owner merges, it uses a fallback that is safe for production. Allow-all is never a safe fallback for consent or permissions: deny, or "not configured". Wave 5 binds the real implementations. Say in your report which ports you consume and provide.
- **Web**: features go under `apps/web/src/features/<your-folder>/`. Use `@kasuwa/ui` components and tokens only, and put every string through i18n with `en`, `fr` and `pcm` catalogs. Pidgin must read as natural Nigerian Pidgin. Register nav items, ⌘K commands and side-panel pages through the existing registries.
- Licence rules from CLAUDE.md §1 apply. Twenty has **none** of these modules, so build from the spec and from public Salesforce, Zoho, HubSpot and Freshdesk documentation.

### Ports

| Port (token) | Owner | Consumers | Purpose |
|---|---|---|---|
| `CHANNEL_SEND_PORT` | W4-5 | W4-3, W4-4, W4-6 | Send WhatsApp/SMS/chat messages and templates through the channel layer |
| `CONSENT_PORT` | W4-9 | W4-4, W4-5, W4-6 | `canContact(personId, channel, purpose)`, DND list, quiet hours |
| `BUSINESS_HOURS_PORT` | W4-3 | W4-5, W4-6, W4-7 | Business-hours calendars and holidays; `addBusinessTime(start, minutes, calendarId)` |
| `SERVICE_PORTAL_PORT` | W4-3 | W4-8 | Ticket list/create/reply for a portal contact; public KB search and read |
| `LEAD_PORT` | W4-1 | W4-4, W4-5, W4-8 | `captureLead(input, source)`, which runs dedup and assignment rules |
| `PRICING_PORT` | W4-2 | W4-8, W4-10 | Price a product for a price book; read quote and invoice summaries |
| `TELEPHONY_PORT` | W4-6 | W4-1, W4-3 | Click-to-call, call history for a record |
| `DOCUMENT_PORT` | W4-10 | W4-2 | Render a template to PDF; send for e-signature |
| `SCORING_PORT` | W4-7 | W4-1, W4-4 | Read a record's lead or deal score |
| `TERRITORY_PORT` | W4-7 | W4-1 | Resolve the territory and its members for an account or lead |

---

## W4-1: Sales core (leads, accounts, contacts, pipelines)

**Owns:** `apps/api/src/modules/{leads,sales}/**`; web `features/{leads,sales}/**`; additive label and seed changes in `core/metadata/standard-objects.ts` (person, company and opportunity definitions only).

1. **Contacts and accounts**:
   - Relabel `person` to Contact/Contacts and `company` to Account/Accounts. Keep the API names, and use a metadata migration for existing tenants.
   - **Account hierarchy**: a `parentAccount` relation, a rollup up the tree, and a hierarchy viewer.
   - **Households / B2C persons**: a `household` object and an account-type flag (B2B/B2C).
   - **Relationship map**: a `contactRole` junction (contact × account or opportunity, role, influence) and an org-chart widget.
   - **Tags**: a tenant-wide tag object and a multi-tag field on contact, account, lead and opportunity.
   - **360° summary widget**: open deals, last contact, open tickets via a port, and consent status via a port.
2. **Leads**:
   - A `lead` object (name, company name, email, phone, source, status, rating, owner, UTM fields).
   - **Conversion**: one transaction that creates or links a contact, an account and an optional opportunity; maps fields with an admin-configurable mapping; keeps lineage on the timeline; and marks the lead converted and read-only.
   - **Assignment rules**: ordered rules with criteria (filter DSL) and a method: round-robin, load-balanced (open leads), territory (via a port), or skill. Re-run them on demand.
   - **Lead capture API**, exposed as `LEAD_PORT`: dedup through the S3 dedup service, then assignment.
   - **Missed-call capture**: an inbound webhook that creates a lead. W4-6 wires the dialler later.
3. **Pipelines**:
   - A first-class `pipeline` entity per object, with stages, a probability per stage, and an optional Blueprint link. An opportunity has a `pipelineId`.
   - Kanban switches by pipeline, and weighted amount = amount × probability.
   - **Deal rotting**: days-in-stage thresholds per stage, a nightly job that flags and notifies the owner, and a "rotting" badge on Kanban cards.
   - **Opportunity extras**: competitors (an object plus a junction), win/loss reason (a required picklist when the stage is closed), opportunity splits (owner %, which must total 100), and sales teams (an opportunity team junction with roles).
   - **Guided selling**: per-stage checklist and tips, shown on the record page. Reuse the Blueprint checklist where possible.
4. **Workflow integration**: trigger `lead.converted`; actions "convert lead" and "assign by rule".
5. **Web**:
   - lead list, record page and convert wizard
   - assignment-rules admin
   - pipelines admin
   - hierarchy and org-chart widgets
   - rotting badges

## W4-2: Products, quotes, CPQ, orders, invoicing, payments

**Owns:** `apps/api/src/modules/{catalog,quotes,billing-docs,payments}/**`; web `features/{catalog,quotes,invoices,payments}/**`.

1. **Catalogue**: `product` (SKU, family, unit, tax category, active); variants (attribute values); `priceBook` (currency, segment, validity); `priceBookEntry`; and discount schedules (volume tiers, slab or range).
2. **Opportunity line items** (`opportunityProduct`): quantity, price, discount, and line total rolled up to the opportunity amount (optional override).
3. **Quotes** (`quote` with `quoteLine`):
   - Build a quote from an opportunity.
   - Versions, status (draft/in review/approved/sent/accepted/rejected/expired), expiry date.
   - **FX rate lock**, using the S3 FX table.
   - **Approval-gated discounts**: a threshold rule starts the S5 approval process.
   - **Bundles** (parent/child lines, fixed or configurable) and simple configuration rules (requires, excludes).
   - Quote template rendered to PDF through `DOCUMENT_PORT`. Until W4-10 lands, use a minimal built-in HTML-to-PDF renderer behind the port.
   - Public quote view link with accept/reject, recorded on the timeline.
4. **Orders and invoices**:
   - Quote → sales order → invoice, plus purchase orders.
   - **Tax**: rule-based VAT at 7.5% (configurable per tenant), multi-tax lines, WHT, and tax-inclusive or tax-exclusive pricing.
   - Invoice numbering via auto-number, credit notes, partial payments, balance due, ageing.
5. **Payments**:
   - A `PaymentProvider` interface with a Paystack driver, a Flutterwave driver and a log driver.
   - Payment links for an invoice or quote.
   - A webhook endpoint with signature verification and idempotent reconciliation: a `payment` record, and the invoice status updated.
   - Workflow trigger `payment.received`; action "send payment link".
6. **Subscriptions / recurring billing**: a `subscription` (plan product, interval, next bill date) and a job that issues the next invoice.
7. **E-invoicing**: an `EInvoiceProvider` interface (NRS MBS) with a sandbox/log driver. Store the IRN, the QR payload and the submission status. **Do not** call real government endpoints.
8. **Web**:
   - product, price-book and discount admin
   - line-item editor on the opportunity
   - quote builder with live totals
   - order and invoice pages
   - payment-link dialog
   - payments list

## W4-3: Customer service (tickets, SLAs, knowledge base, surveys)

**Owns:** `apps/api/src/modules/{service,business-hours,knowledge,surveys}/**`; web `features/{service,knowledge,surveys}/**`.

1. **Business hours and holidays** (exposed as `BUSINESS_HOURS_PORT`):
   - Calendars with weekly hours and a time zone.
   - Holiday sets, seeded with Nigerian public holidays, and support for movable dates entered per year (Islamic holidays).
   - Business-time arithmetic, with thorough unit tests.
2. **Tickets** (`ticket` object):
   - Number, subject, description, status (new/open/pending/on hold/solved/closed), priority, type, channel, contact, account, assignee, queue, programme.
   - Ticket threads: public replies and internal notes, with email via S6.
   - Merge and split tickets; parent/child.
3. **Queues and assignment**: queues with members and skills, and round-robin or load-based assignment. Assignment uses the same rule engine pattern as W4-1, but implement your own; don't import theirs.
4. **SLAs and entitlements**:
   - SLA policies by criteria, with milestones (first response, next response, resolution) measured in business hours.
   - Pause while the ticket is pending.
   - Warning and breach events go to outbox and workflow triggers (`sla.warning`, `sla.breached`).
   - Escalation rules (reassign, notify, raise priority).
   - Entitlements per account (support plan, hours or cases remaining).
5. **Macros**: a set of field changes plus a reply template, applied in one click.
6. **Knowledge base**:
   - Articles with categories, locale variants, versions, a draft → review → published approval flow, and internal or public visibility.
   - Full-text search plus pgvector semantic search, using the S7 gateway embeddings.
   - Suggested articles on a ticket.
7. **Surveys**:
   - CSAT and NPS sent on solve, by email via S6 or by WhatsApp/SMS via `CHANNEL_SEND_PORT`.
   - Public response page; results on the ticket and in reports.
8. **AI answer bot**: RAG over the published knowledge base (S7 gateway), returning an answer with article citations. Used by the portal and by W4-5's chatbot.
9. **Portal contract**: implement `SERVICE_PORTAL_PORT` for W4-8. Do not build the portal UI.
10. **Web**:
    - ticket list
    - agent ticket workspace (thread, macros, suggested articles, SLA countdown)
    - queues, SLA, business-hours and macros admin
    - knowledge-base editor with review
    - survey results

## W4-4: Marketing automation

**Owns:** `apps/api/src/modules/{marketing,segments,forms,sequences}/**`; web `features/{marketing,segments,forms,sequences}/**`. You may extend `modules/campaigns` (S6) additively for A/B tests and channel broadcasts.

1. **Dynamic segments**:
   - A rule builder over contacts and leads (filter DSL, including related-object conditions).
   - Live or scheduled materialisation, and segment membership history.
   - Automatic exclusion of contacts that lack consent or are on DND, via `CONSENT_PORT`.
2. **Journeys / nurture flows**:
   - A journey canvas with entry (segment join, form submit, event), steps (send email/WhatsApp/SMS, wait, wait-until-event, branch on engagement or field, update field, add to list, notify owner) and goal or exit criteria.
   - Per-contact enrolment state.
   - Build on the S5 workflow engine where it fits (it has delays and waits), and add marketing step types through the S5 action registry.
3. **Sequences / cadences** (sales engagement):
   - Multi-step, multichannel (email via S6, WhatsApp/SMS via `CHANNEL_SEND_PORT`, call task, manual task).
   - Reply detection stops the sequence.
   - Throttling and quiet hours (via `CONSENT_PORT`).
   - Per-mailbox daily limits.
4. **Lead scoring rules**: points for demographic fields and for engagement events (opens, clicks, form submits, page visits), decay over time, a score field, and grade thresholds. The AI score is W4-7's; keep both.
5. **Forms and landing pages**:
   - Form builder (fields mapped to lead or contact, hidden UTM fields, consent checkboxes that write to the consent ledger via the port, captcha-ready hook).
   - Embeddable script and hosted page.
   - Submissions go to `LEAD_PORT`.
   - Simple landing-page builder (blocks: hero, text, form, image) served on a public route.
6. **Attribution**: capture UTM parameters and the first/last touch on lead/contact/opportunity, plus a campaign influence report.
7. **A/B tests** on email campaigns: split %, a winner metric, and an automatic winner after N hours.
8. **WhatsApp and SMS broadcasts**: a template picker, an audience from a segment, a pre-send cost estimate in tenant currency, quiet-hours enforcement, and opt-out keywords (STOP, "Comot", …) applied within 60 seconds via the consent port.
9. **Events**: `marketingEvent` (in-person or online), registrations, check-in and attendance status. Registration is a form.
10. **Web visitor tracking**: a first-party JS snippet, a page-view endpoint, identification of known contacts by form or link token, and visits shown on the timeline.
11. **Web**:
    - segment builder
    - journey canvas and enrolment view
    - sequence editor and "my sequence tasks"
    - scoring rules
    - form and landing builders
    - A/B setup
    - broadcast composer
    - events
    - attribution report

## W4-5: Omnichannel inbox

**Owns:** `apps/api/src/modules/{channels,inbox,routing,chatbots,ussd}/**`; web `features/{inbox,channels,chatbots}/**`; the embeddable web-chat widget as a new workspace `apps/webchat`.

1. **`ChannelProvider` SPI**:
   - Capabilities (templates, media, interactive messages, read receipts, session window), send, inbound webhook parse, status callbacks, and cost per message.
   - Provides `CHANNEL_SEND_PORT`.
2. **WhatsApp Business Cloud API**:
   - Multiple numbers per tenant.
   - Template sync with category and status.
   - Enforce the 24-hour session window: free-form text inside it, templates only outside it.
   - Interactive buttons and lists; media in and out (S4 files).
   - Webhook signature check; quality rating; cost estimator per country.
   - A fake driver for tests. **Never** call Meta in tests.
3. **SMS**:
   - Drivers for Africa's Talking, Termii and Twilio, plus a log driver.
   - Sender IDs; DND vs transactional routes; least-cost routing across configured providers; two-way inbound.
4. **Web chat**: a small embeddable widget (`apps/webchat`, under 50 KB gzipped) with a pre-chat form, file upload and offline → email.
5. **Other channels** (P1, only after the above are done): Messenger, Instagram DM and Telegram drivers.
6. **Conversations**:
   - `conversation` and `message` objects.
   - Unified threading per contact across channels, contact matching by phone/email, and auto-create a lead via `LEAD_PORT`.
   - Messages appear on the contact timeline.
7. **Routing**: queues, skills (language, product, programme), agent capacity units per channel, push (auto-assign) and pull modes, agent presence (online/away/offline), and overflow.
8. **SLAs**: first-response and next-response timers via `BUSINESS_HOURS_PORT`, with breach events.
9. **Inbox UI** (`features/inbox`):
   - Open/snoozed/done, preset filters (mine, unassigned, mentions), bulk actions, keyboard triage, split view with a contact side panel.
   - Canned responses with variables, internal notes, transfer to agent or queue, and collision detection (someone else is typing or viewing) over SSE.
10. **Chatbots**:
    - A no-code bot builder (nodes: message, question, buttons, condition, set field, handoff, AI answer via W4-3's answer bot or the S7 gateway).
    - Bot → human handoff with context.
11. **USSD** (P1): session builder (menu tree → CRM actions) with an Africa's Talking USSD driver.
12. **Workflow integration**: trigger `message.received`; actions "send WhatsApp template", "send SMS", "assign conversation".

## W4-6: Contact centre (dialler integration, scripting, dispositions, QA, wallboards)

The dialler (`c:\dev\ideas\Dialler`) and WFM are **already built**. Read `Dialler/docs/HANDOFF.md` and `Dialler/docs/ARCHITECTURE.md` to learn its APIs and events. **Do not modify the Dialler repo.** Build the integration in Kasuwa only.

**Owns:** `apps/api/src/modules/{telephony,scripting,dispositions,qa,wallboards}/**`; web `features/{telephony,scripting,qa,wallboards}/**`.

1. **`TelephonyProvider` SPI**: click-to-call, call events in (ringing/answered/ended/dispositioned), recording URLs, agent state.
   - A Dialler driver that uses the dialler's documented API and events.
   - A fake driver for tests.
   - Provides `TELEPHONY_PORT`.
2. **Calls**:
   - A `call` object (direction, from/to, duration, recording ref, disposition, campaign, agent, programme).
   - Linked to contact, lead, account, opportunity and ticket.
   - Shown on the timeline, and in a call-history widget.
3. **Screen-pop**: on an inbound or answered event, resolve the contact by number and push a pop (contact, last 5 interactions, open tickets via the port, programme script) to the agent's browser over SSE. Target under 1.5 s; test the resolution path.
4. **Click-to-call** on phone fields everywhere (a web field renderer action) and a softphone launcher that deep-links or embeds the dialler console.
5. **Dispositions**:
   - Disposition trees per programme or campaign, with required fields per disposition and wrap-up time.
   - Write the outcome back to the call, contact, lead, opportunity and ticket (configurable mapping).
   - Callback scheduling creates a task.
   - Workflow triggers `call.ended` and `call.dispositioned`; action "start dialler campaign" (via the SPI).
6. **Scripting**:
   - Visual script builder (nodes: say, question, branch, embedded form writing CRM fields, mandatory compliance statement that must be acknowledged, end).
   - Variables from the record; versions with publish and A/B variants.
   - Agent script runner panel on the record page and in the screen-pop.
7. **Recordings**:
   - Retention policy per programme, and legal-hold flag.
   - Playback through a permission flag, with watermark text overlay and audit events (`recording.played`).
8. **QA**:
   - Scorecards (sections, weighted questions, auto-fail items).
   - Evaluations on calls or conversations, random sampling rules, calibration sessions (several evaluators, variance), coaching notes, and a dispute flow.
   - AI auto-scoring of a transcript against a scorecard via the S7 gateway, marked as AI and editable.
9. **Wallboards**:
   - A real-time wallboard per programme (calls waiting, ASA, AHT, SLA %, abandon %, agent states).
   - Data comes from a `WallboardSource` port. Write a Dialler driver if the dialler exposes these metrics; otherwise use a driver computed from Kasuwa call records. SSE refresh.
10. **WFM hooks**: publish agent-state and call events as outbox events, documented for the WFM team to consume. Read schedule adherence through a `WFM_PORT` with a "not configured" fallback.
11. **Web**:
    - call history
    - screen-pop
    - disposition and script builders
    - script runner
    - QA scorecard builder, evaluation form, calibration and disputes
    - wallboard page

## W4-7: Revenue intelligence and analytics

**Owns:** `apps/api/src/modules/{territories,forecasting,gamification,insights}/**`, plus extensions inside `modules/dashboards/**` (S2's reports and dashboards); web `features/{territories,forecasting,gamification,insights}/**` and `features/dashboards/**`.

1. **Territories**:
   - Territory models (one active model, others in planning) and a hierarchy.
   - Rules on account fields (country, state, industry, size).
   - Automatic assignment of accounts, with their contacts and opportunities following, and member roles per territory.
   - Re-run assignment on demand.
   - Provides `TERRITORY_PORT` for W4-1's assignment rules.
2. **Fiscal calendars**: standard or custom fiscal years, quarters and periods per tenant.
3. **Forecasting**:
   - Forecast categories (pipeline, best case, commit, closed) mapped from stages.
   - Quotas per user, team or territory per period.
   - Rollups by role hierarchy and territory, manager adjustments with history, and attainment.
   - Forecast page with drill-down.
4. **Reports**:
   - Joined (cross-object) reports.
   - Funnel, cohort, gauge and heatmap charts.
   - Dashboard-wide filters.
   - Report subscriptions are already in S2; extend them, don't duplicate them.
5. **AI and predictive** (S7 gateway):
   - Lead and deal scoring with explanations: feature-based baseline plus an LLM explanation. Store the score and reasons.
   - Next-best-action suggestions on the record page.
   - Anomaly alerts (pipeline drop, mass export, off-hours access) as notifications.
   - Natural-language questions to report definitions ("deals won last quarter by region").
   - Provides `SCORING_PORT`.
6. **Gamification**: targets, leaderboards (by metric and period), badges (rule-based), contests with start and end, and a team TV view.
7. **Data quality**: completeness and validity scores per record and per object, a stale-record report, and a mass-transfer tool (reassign owner in bulk with a filter).
8. **Warehouse sync** (P1): scheduled export of objects to an external Postgres schema (driver interface; BigQuery and Snowflake stubs).

## W4-8: Portals and collaboration

**Owns:** `apps/api/src/modules/{portal,partners,community,chatops}/**`; web `apps/web/src/app/(portal)/**` and `features/{portal,partners,community,chatops}/**`.

1. **Portal framework**:
   - External portal users, separate from tenant members: a contact or partner contact linked to a portal user.
   - Invite flow; password plus email OTP or SSO; sessions.
   - Portal roles; branding per portal (logo, colours via tokens, custom domain record).
   - Every portal query is scoped to the user's own account, programme or partner. Prove it with isolation cases.
2. **Customer self-service portal** (via `SERVICE_PORTAL_PORT` from W4-3):
   - my tickets (list, create, reply, attachments)
   - KB search and articles
   - answer bot
   - CSAT
3. **Community forums**: categories, topics, replies, upvotes, best answer, moderation queue, and an "escalate topic to ticket" action.
4. **Partner portal**:
   - Partner accounts and tiers.
   - **Deal registration** with approval (S5 approvals) and conflict detection against existing opportunities.
   - Lead distribution to partners (rules plus accept/reject with SLA).
   - MDF requests and claims with approval.
   - Partner-visible opportunities, and shared assets.
5. **BPO client portal** (K25):
   - Stakeholder login scoped to their programmes.
   - Live SLA dashboard, reports and ticket view.
   - Usage statements (via ports; show "not available" when a port is unbound).
   - Script approval queue (W4-6 scripts via a port).
   - Recordings and QA results through permissioned ports.
6. **Slack and Microsoft Teams**:
   - A `ChatOpsProvider` interface (Slack driver, Teams driver, log driver).
   - Notifications for assignments, mentions, approvals and SLA breaches; an approve/reject action from the message.
   - `/kasuwa` slash command (search a record, create a task).
   - Per-tenant OAuth install records.
7. **Web**:
   - the three portals as a distinct, light, brandable layout
   - admin pages: portal users, branding, partner programmes, community moderation, chat integrations

## W4-9: Compliance and data protection

**Owns:** `apps/api/src/modules/{compliance,consent,privacy}/**`; web `features/{compliance,privacy}/**`; **additive** changes in `apps/api/src/core/records/**` and `core/crypto/**` for field encryption only.

1. **Consent ledger**, exposed as `CONSENT_PORT`:
   - Consent records (person, purpose, channel, lawful basis, status, evidence such as source, IP, text version and timestamp, expiry).
   - Communication preferences per contact.
   - `canContact(personId, channel, purpose)` combines consent, DND and quiet hours.
   - POPIA s.69 opt-in mode per tenant.
2. **DND / suppression**:
   - A tenant DND list and an NCC DND registry import (CSV upload; the API is a driver stub).
   - Normalised E.164 numbers.
   - Quiet hours per country (default 08:00–20:00 local), overridable per tenant.
3. **DSAR**:
   - Access and erasure requests with identity-verification status and a due date (statutory clock).
   - Access produces a ZIP of everything held about the person (records, timeline, messages, files).
   - Erasure anonymises or deletes across objects, respecting legal hold, and produces a certificate.
4. **Retention policies** per object or programme (age plus criteria → delete or anonymise), a nightly job, dry-run preview, and purge certificates (hash-signed PDF or JSON).
5. **Legal hold** on records, persons or programmes. It blocks deletion, retention and DSAR erasure, with an audit trail.
6. **Field-level encryption**:
   - An admin marks a TEXT, EMAILS or PHONES field "encrypted".
   - Values are stored with AES-256-GCM under a per-tenant data key wrapped by the master key; a blind index (HMAC) supports equality filters.
   - Decryption only for actors with read access, and every decrypt of a sensitive field emits a `sensitive_field.viewed` audit event.
   - Changes to `core/records` must be additive and well-tested; the existing records suites must stay green.
7. **Registers**: cross-border transfer register, DPIA templates, sub-processor list, and a DPA generator with NDPA, POPIA and Kenya DPA templates (versioned, click-through acceptance).
8. **Web**:
   - consent tab on the contact record page
   - DND list
   - DSAR queue
   - retention policies with preview
   - legal holds
   - encrypted-field toggle in the data-model field editor (additive)
   - registers

## W4-10: Documents, e-signature, offline PWA and customisation extras

**Owns:** `apps/api/src/modules/{documents,esign,sandboxes,buttons}/**`; web `features/{documents,esign,sandboxes,buttons,offline}/**`; additive changes to `apps/web/src/shell/**` and `apps/web/public/**` for the service worker only.

1. **Document generation**, exposed as `DOCUMENT_PORT`:
   - Templates (rich text plus merge fields plus repeating line tables) rendered to PDF and DOCX from any record.
   - Generated files stored via S4 files and linked to the record.
   - A file library with folders and record links.
2. **E-signature** (native):
   - Envelope with signers, order and fields placed on the PDF.
   - Emailed signing link, signature capture (typed or drawn), and OTP verification.
   - Audit certificate (hashes, IPs, timestamps) and status events (`document.signed`).
   - **Proposal tracking**: viewed, time on page.
3. **Offline PWA and low bandwidth**:
   - Service worker, IndexedDB cache of recently viewed records and my tasks, a queue of offline writes replayed with conflict detection (`If-Match`), and an offline indicator.
   - Low-bandwidth mode setting: no avatars or images, reduced polling.
   - Home screen under 150 KB on repeat visits; report the measured number.
4. **Geolocation check-in** for field sales: check-in and check-out on an account or contact, with coordinates (GEOLOCATION field) and an optional photo.
5. **Map view** (the `MAP` view type): accounts or contacts on a map using Leaflet with OpenStreetMap tiles (no API key), and simple route ordering for a day's visits.
6. **Custom buttons**: admin-defined record-page and list buttons that open a URL with merge fields, run a workflow, or run a logic function. Visibility uses an expression.
7. **Sandboxes and config deployment**:
   - Export a tenant's configuration (objects, fields, layouts, views, workflows, roles) as a manifest, using the S8 universal-ID manifest format.
   - Import it into another tenant as a sandbox, with optional masked sample data.
   - A diff/preview, then deploy.
8. **Card scanning** (P2, only if time allows): photo → OCR via the S7 gateway vision model → new contact form.
