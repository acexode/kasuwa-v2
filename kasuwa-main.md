# Kasuwa CRM: Market Research, PRD, Technical Implementation Plan and Claude Design Prompt Pack for an Africa-First, BPO-Grade Multi-Tenant CRM

Build it, but build it as a combined CRM and contact-centre platform. The core should be WhatsApp-native engagement, Naira and local-currency billing, NDPA/GAID compliance and BPO multi-client isolation. No incumbent (Salesforce, Zoho, HubSpot, Dynamics) offers that combination natively, and it is the only defensible wedge against global vendors that bill in dollars at $14–$550 per user per month.

## TL;DR

- **The market gap is real and specific.** Zoho is strong on affordable breadth: Blueprint, Canvas, built-in inventory/invoicing, WhatsApp and a $14–$52 ladder. Salesforce is strong on enterprise depth: Flow, Omni-Channel routing, Experience Cloud portals, CPQ, Territory Management and Agentforce, on a $25–$550 ladder. Neither is built around Africa's operating realities: WhatsApp-first customers, NCC DND rules, FIRS/NRS e-invoicing, Paystack/Flutterwave/MoMo payments, NDPA cross-border rules or BPO multi-client tenancy. Kasuwa should unify the Zoho and Salesforce features your BPO actually uses and add these Africa and BPO layers as first-class modules.
- **Architecture:** a TypeScript modular monolith (NestJS + Next.js), not microservices. It sits on PostgreSQL with row-level security and a Salesforce-style metadata engine for custom objects. Redis/BullMQ, OpenSearch and S3-compatible storage support it. FreeSWITCH/WebRTC handles telephony, the WhatsApp Cloud API handles messaging, and Claude handles AI. The primary region is AWS Cape Town or Azure South Africa, with Lagos edge/local hosting for data-residency-sensitive tenants. This is the fastest path for a Claude Code–driven team and can later split into services along clean module boundaries.
- **Plan:** MVP in about 2 weeks with a core team of about 12 plus Claude Code. The MVP covers core CRM, unified WhatsApp/SMS/email inbox, softphone and preview/progressive dialer, ticketing, BPO client isolation, Naira billing and NDPA tooling, and your own BPO is tenant #1. v1 follows at about 1 month: predictive dialer, QA, WFM-lite, marketing automation, CPQ/e-invoicing, AI agent assist and marketplace. v2 follows at about 2 months: AI agents, low-code app builder, partner portals and expansion to Kenya, Ghana, South Africa and francophone markets. Price in local currency at roughly 40–60% below Zoho-plus-contact-centre stacks, with usage-based messaging and AI credits.

---

# PART 1 — CRM MARKET & FEATURE RESEARCH

## 1.1 Key findings

1. **Price ladders (2026 list, per user/month, annual billing, USD):**
   - **Salesforce Sales Cloud:** Starter $25, Pro $100, Enterprise $175, Unlimited $350 and Agentforce 1 Sales $550, plus a $0 Free Suite capped at 2 users. Prices were checked July 2026.\[1\] They reflect Salesforce's 1 August 2025 increase, which its newsroom described as "an average of 6%" and which applied only to Enterprise and Unlimited editions: Enterprise went from $165 to $175 and Unlimited from $330 to $350, per Redress Compliance. Starter and Pro prices did not change.
   - **Zoho CRM:** Free (3 users), Standard $14, Professional $23, Enterprise $40, Ultimate $52.\[2\]
   - **HubSpot:** Sales Hub Professional about $90–$100/seat and Enterprise $150/seat, plus one-time onboarding of $1,500/$3,500.\[3\]\[4\]
   - **Dynamics 365 Sales:** Professional $65, Enterprise $105, Premium $150.\[5\]
   - **Pipedrive:** $14–$79 annual ($24–$99 monthly).\[6\]
   - **Twenty (open source):** Cloud Pro is $9/user/month.\[7\]
2. **Salesforce's AI is now metered separately.** Agentforce has a $5 user licence (credits bought separately), $125/user add-ons for Sales/Service, $500 per 100,000 Flex Credits, or $2 per conversation for customer-facing agents.\[8\] HubSpot (Credits) and Microsoft (1,000 Copilot Credits per Sales Premium user) are converging on the same hybrid seat-plus-usage model.\[3\]\[9\] **Implication for Kasuwa:** usage-based AI and messaging credits are now an accepted pricing norm, so you can adopt them without market resistance.
3. **Contact-centre platforms add a second expensive seat for BPOs.** Genesys Cloud CX runs from $75 (CX1) to $240 (CX4) per user/month with a $2,000/month minimum.\[10\] NICE CXone Mpower Ultimate is $249/agent/month plus $0.25 per AI session. Five9 starts around $119 and Talkdesk around $85.\[10\]\[11\]\[12\] A BPO paying for Salesforce Service Cloud Enterprise ($175) plus a Genesys CX2 seat ($115) is spending about $290/agent/month before telephony. This is the stack-collapse opportunity.
4. **WhatsApp is the primary channel and its cost model is changing:**
   - Meta moved to per-message pricing on 1 July 2025.\[13\]
   - From 1 October 2026 it starts charging service messages and in-window utility messages, with a free tier of 1,000 service messages per business phone number per month.\[13\]\[14\]
   - Nigeria rates: about $0.062 per marketing message and $0.0101 per chargeable utility message (Techpoint, citing Meta's rate card).\[14\] Older BSP rate cards list $0.0516 marketing and $0.0067 utility, so rates are moving and must be data-driven in the product, not hard-coded.\[15\]
   - WhatsApp business-initiated calling is not available for Nigeria-registered business numbers, which affects voice-over-WhatsApp plans.\[16\]
5. **Compliance is now concrete in Nigeria:**
   - The GAID was issued 20 March 2025 and took effect 19 September 2025. It replaced the NDPR and operationalises the NDPA 2023, including DCPMI registration, annual Compliance Audit Returns, DPIAs and NDPC approval of cross-border transfer instruments.\[17\]\[18\]\[19\]
   - The NRS (formerly FIRS) MBS e-invoicing platform went live 1 August 2025. Enforcement starts with large taxpayers (≥₦5bn turnover), then medium taxpayers (₦1bn–₦5bn) from 1 July 2026, then smaller taxpayers from July 2027.\[20\]
   - The NCC's 2442 DND regime governs promotional messaging and calls.\[21\]
   - Any CRM selling to Nigerian enterprises must support all three natively.
6. **No hyperscaler region exists in Nigeria.** AWS has a Lagos Local Zone, but its nearest full region is Cape Town. Azure's nearest regions are South Africa North/West, and GCP's is Johannesburg.\[22\]\[23\] Local providers (Rack Centre, MainOne/Equinix, Galaxy Backbone, and new entrants such as AFRICLOUD's Lagos region) fill the gap.\[24\] The National Digital Economy and E-Governance Bill has been reported as aiming to mandate localisation of sensitive data. It was introduced in July 2024, sponsored by Hon. Adedeji Olajide, and had a joint National Assembly public hearing in November 2025. Separately, a Kasi Cloud press release (GlobeNewswire, 19 May 2026) says the already-issued National Cloud Policy 2025 "mandates in-country hosting for sensitive government and financial data". Design for "region-pluggable" tenancy from day one.
7. **Local CRM competitors are SME-focused and thin.** CRM Africa, Revwit (marketed as "Africa's first B2B Sales CRM"), Mahala CRM (marketed as "Africa's first 100% free CRM") and messaging-led players such as Arkesel compete mostly on price and WhatsApp/mobile-money fit.\[25\]\[26\]\[27\] None is positioned as an enterprise, multi-tenant, BPO-grade platform. The enterprise and BPO segment is open.

## 1.2 Vendor landscape

| Category | Vendors | Relevance to Kasuwa |
|---|---|---|
| Enterprise suites | Salesforce (Sales/Service/Marketing Cloud, Agentforce, Data Cloud), Microsoft Dynamics 365, Oracle CX (Sales/Service/Eloqua), SAP Sales & Service Cloud, SugarCRM, Creatio | Benchmark for depth: metadata platform, security, territory, CPQ, portals, AI agents |
| Mid-market all-in-one | Zoho CRM / CRM Plus / Zoho One (Desk, SalesIQ, Campaigns, Bigin, Analytics, Books), HubSpot (Sales/Service/Marketing/Content/Data/Commerce Hubs), Freshworks (Freshsales, Freshdesk, Freshcaller), Bitrix24, Odoo CRM | Benchmark for breadth-per-dollar and ease of setup: your users' daily expectations |
| Sales-first / modern | Pipedrive, Close, Copper, Insightly, Monday CRM, Attio | Benchmark for UX speed, pipeline ergonomics, built-in calling/sequences (Close), flexible data model (Attio) |
| Open source | Twenty (AGPL-3.0, NestJS/React/Postgres, metadata-driven),\[28\]\[29\] EspoCRM, SuiteCRM, Vtiger | Architecture references; Twenty is the closest modern reference for a metadata engine |
| CCaaS / CX (BPO) | Genesys Cloud CX, NICE CXone, Five9, Talkdesk, Zendesk, Freshdesk/Freshcaller, Amazon Connect | Benchmark for dialer, routing, WFM, QA, wallboards and compliance |
| African CRM / engagement | CRM Africa, Revwit, Mahala CRM, Arkesel, Engage Messaging; WhatsApp BSPs; CPaaS: Africa's Talking, Termii, Infobip, Twilio | Local price anchors and integration partners (SMS/USSD/voice/WhatsApp) |
| African payments / KYC | Paystack, Flutterwave, Interswitch, Remita, Monnify, Squad;\[30\] M-Pesa, MTN MoMo; Smile ID, Youverify, Dojah, VerifyMe | Native integrations (billing and in-CRM payment links, identity checks) |

## 1.3 Pricing reference (2026 list, USD per user/month unless stated)

| Vendor | Entry | Mid | Top | Notes |
|---|---|---|---|---|
| Salesforce Sales/Service Cloud | Free Suite (2 users); Starter $25 | Pro $100; Enterprise $175 | Unlimited $350; Agentforce 1 $550 | Enterprise+ annual only. Web Services API is a $25/user add-on on Pro and below. Premier Support is 30% of net licence fees\[1\] |
| Salesforce Agentforce | $5 user licence + Flex Credits | $125/user add-on (Sales/Service) | Included in Agentforce 1 | $500 per 100k Flex Credits, or $2 per conversation\[8\] |
| Salesforce Marketing | Marketing Cloud Growth from $1,500/org/month | Account Engagement from $1,250/org/month\[31\] | — | Org-priced, not per seat |
| Zoho CRM | Free (3 users); Standard $14 | Professional $23; Enterprise $40 | Ultimate $52; CRM Plus $57 | Bigin from $7. Team User add-on $9. Monthly billing is 25–52% higher\[32\] |
| HubSpot | Free; Starter ~$15–$20/seat | Sales/Service Pro ~$90–$100/seat | Sales/Service Enterprise $150/seat | Onboarding $1,500 (Pro)/$3,500 (Ent). Marketing Hub Pro ~$800–$890/month incl. 3 seats; Enterprise $3,600/month\[33\]\[34\] |
| Dynamics 365 Sales | Team Member $8 | Professional $65; Enterprise $105 | Premium $150 | Premium includes 1,000 Copilot Credits per user\[9\] |
| Pipedrive | Lite $14 | Growth $39; Premium $49 | Ultimate $79 | Monthly: $24/$49/$79/$99.\[35\] Campaigns, LeadBooster etc. are add-ons\[36\] |
| Twenty | Self-host free (AGPL) | Cloud Pro $9 | — | Native MCP server\[7\] |
| Genesys Cloud CX | CX1 $75 | CX2 $115 | CX4 $240 | $2,000/month minimum |
| NICE CXone | Core ~$110 | — | Mpower Ultimate $249 + $0.25/AI session | Strong WFM/QA |
| Five9 / Talkdesk | Five9 from ~$119; Talkdesk from ~$85 | — | — | Quote-based at scale |

Pricing caveat: Pipedrive plan names and prices vary across 2026 sources. Some list Essential/Advanced/Professional/Power/Enterprise at $14–$99,\[37\] while others list the current Lite/Growth/Premium/Ultimate.\[6\] Treat the official pricing page as authoritative at purchase time. Prices for Freshworks, Monday, Sugar, Oracle, SAP, Odoo, Bitrix24, Creatio, Insightly, Copper, Close, Attio and Vtiger were not verified for this report and are excluded from the table.

## 1.4 Consolidated feature inventory (by domain)

This is the union of capabilities across the vendors above, which Kasuwa's module list is built from.

1. **Contacts, accounts, leads:** leads, contacts, accounts/companies, households/B2C persons, account hierarchies, relationship maps, lead capture (web forms, WhatsApp click-to-chat, missed calls, USSD, imports), lead assignment rules (round-robin, territory, skill), lead conversion, duplicate rules and merge, enrichment, tags, segments, list views, Kanban/table/map views, 360° timeline, consent/communication preferences.
2. **Pipeline & opportunities:** multiple pipelines, stages with probabilities, stage-gating (Zoho Blueprint / Salesforce Path + validation), deal rotting, products on deals, competitors, contact roles, splits, sales teams, win/loss reasons, deal rooms, guided selling.
3. **Quotes, CPQ, products, price books, invoicing:** product catalogue, variants, price books by currency/segment, discount schedules, approval-gated discounts, bundles, quote templates/PDF, e-signature, sales orders, purchase orders, invoices, payment links, subscriptions/recurring billing, tax rules, e-invoicing clearance.
4. **Activities:** tasks, calls, meetings, events, reminders, cadences, calendar sync (Google/Microsoft), meeting scheduler/booking pages, notes, check-ins (field sales, geolocation).
5. **Email & sequences:** two-way email sync, shared inboxes, templates with merge fields, tracking (opens/clicks), sequences/cadences with multichannel steps, send-time optimisation, bounce/unsubscribe handling, deliverability (DKIM/SPF/DMARC).
6. **Telephony:** CTI connectors, built-in softphone (WebRTC), click-to-call, inbound routing, IVR, queues, ACD, call recording, voicemail drop, local presence numbers, power/preview/progressive/predictive dialers, call dispositions, whisper/barge/monitor, transcription and call analytics.
7. **Omnichannel inbox:** WhatsApp Business Platform, SMS, USSD, email, web chat, in-app chat, Facebook Messenger, Instagram DM, X, TikTok, Telegram, Apple/Google business messaging, unified conversation threading, routing, SLAs, canned responses, templates, chatbots.
8. **Marketing automation:** segments/lists, email campaigns, SMS/WhatsApp broadcasts, journeys/nurture flows, lead scoring, landing pages, forms, UTM/attribution, A/B testing, event management, social publishing, web visitor tracking, consent management.
9. **Customer service:** cases/tickets, queues, assignment and omni-channel routing, SLAs/entitlements and milestones, escalation, macros, knowledge base with versioning, customer self-service portal, community forums, CSAT/NPS surveys, bots, field service.
10. **Workflow automation:** record-triggered/scheduled/event-triggered flows, blueprints/state machines, approval processes (multi-step, parallel), assignment rules, escalation rules, webhooks, custom functions (Deluge/Apex equivalents), orchestration across departments (Zoho CommandCenter / Salesforce Flow Orchestration).
11. **AI:** predictive lead and deal scoring, forecasting, anomaly detection, conversation intelligence, summarisation (calls, emails, records), generative email/replies, next-best-action, agent assist (real-time suggestions, knowledge surfacing), autonomous AI agents (SDR, service), natural-language reporting, data enrichment, MCP/agent connectivity.
12. **Reporting & analytics:** standard/custom reports, joined reports, dashboards, scheduled delivery, forecasting (quota, category, rollups), cohort/funnel analysis, embedded BI, data export/warehouse sync.
13. **Customisation:** custom objects/modules, custom fields (incl. formula, rollup, lookup, multi-select), page layouts, record types, validation rules, Lightning/Canvas-style page builders, low-code app builders, custom buttons, scripting, sandboxes, change management/deployments.
14. **Territory management:** territory models and hierarchies, rules-based account assignment, territory forecasts, multiple models.
15. **Documents & e-signature:** document generation, attachments, file libraries, e-sign (Zoho Sign, Salesforce/DocuSign), proposal tracking.
16. **Mobile:** native iOS/Android, offline access, card scanning, geolocation check-in, push notifications, mobile dialer.
17. **Integrations:** marketplace (AppExchange 7,000+ listings versus Zoho Marketplace ~1,000), REST/GraphQL/bulk APIs, webhooks, streaming/CDC events, iPaaS connectors, SDKs, MCP servers.
18. **Data management:** import wizards with mapping, dedup rules, mass update/transfer, backups/export, recycle bin, data enrichment, data quality scores.
19. **Security & compliance:** roles and hierarchy, profiles/permission sets, sharing rules, field-level security, record-level access, audit logs/field history, event monitoring, SSO (SAML/OIDC), MFA, IP restrictions, encryption at rest/BYOK, data residency, retention policies, DSAR tooling.
20. **Global:** multi-currency with dated exchange rates, multi-language UI, multi-timezone, multi-company/business units, fiscal calendars.
21. **Collaboration:** feeds, @mentions, record chat, Slack/Teams integration, shared views.
22. **Gamification:** leaderboards, contests, badges, targets (Zoho Motivator, Freshsales, Bitrix24).
23. **Partner/channel portals:** partner deal registration, lead distribution, MDF, partner and customer communities (Salesforce Experience Cloud, Zoho portals).
24. **BPO/CCaaS-specific (from Genesys/NICE/Five9/Talkdesk):** multi-tenant client programmes, campaigns, dialer pacing, scripting, dispositions, QA scorecards and calibration, WFM forecasting/scheduling/adherence, real-time wallboards, speech analytics, PCI-safe payment capture, recording retention policies.

## 1.5 Feature comparison matrix

Legend: ● native/strong · ◐ partial, higher tier or basic · ○ add-on/separate product · ✗ not offered or requires third party. This matrix synthesises vendor documentation and third-party reviews as understood at time of writing. Verify individual cells before external publication.

**Table A — Enterprise and mid-market suites**

| Capability | Salesforce | Zoho CRM (+Zoho One) | HubSpot | Dynamics 365 | Freshworks | Oracle CX | SAP Sales/Service Cloud | SugarCRM | Creatio |
|---|---|---|---|---|---|---|---|---|---|
| Leads/contacts/accounts | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| Multiple pipelines & stage gating | ● (Path, validation) | ● (Blueprint) | ● | ● (BPF) | ● | ● | ● | ● | ● |
| CPQ / quotes | ○ (Revenue Cloud) | ◐ (quotes built in) | ◐ (Commerce Hub) | ◐ | ◐ | ● | ● | ◐ | ◐ |
| Invoicing / orders | ○ | ● (inventory: SO/PO/invoices) | ◐ (payments) | ◐ | ◐ | ◐ | ● | ◐ | ◐ |
| Built-in telephony / dialer | ○ (Service Cloud Voice) | ◐ (Zoho Voice, PhoneBridge) | ◐ (calling) | ○ (Teams/Contact Center) | ● (Freshcaller) | ○ | ○ | ○ | ◐ |
| Predictive dialer | ✗/○ | ✗ | ✗ | ○ | ◐ | ✗ | ✗ | ✗ | ✗ |
| WhatsApp native | ○ (messaging add-on) | ● | ● | ○ | ● | ○ | ○ | ○ | ◐ |
| USSD | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Marketing automation | ○ (Marketing Cloud) | ○ (Campaigns/Marketing Plus) | ● (Marketing Hub) | ○ (Customer Insights) | ◐ | ○ (Eloqua) | ○ (Emarsys) | ○ (Sugar Market) | ● |
| Ticketing / SLAs / KB | ● (Service Cloud) | ○ (Zoho Desk) | ● (Service Hub) | ● (Customer Service) | ● (Freshdesk) | ● | ● | ● (Sugar Serve) | ● |
| Self-service / partner portals | ● (Experience Cloud) | ◐ (portals) | ◐ | ● (Power Pages) | ◐ | ◐ | ◐ | ◐ | ◐ |
| Visual workflow / approvals | ● (Flow) | ● (Workflow, Blueprint, CommandCenter) | ● | ● (Power Automate) | ◐ | ● | ● | ● (SugarBPM) | ● (BPM) |
| Custom objects & low-code | ● | ● (Enterprise+) | ◐ (Enterprise) | ● (Power Apps) | ◐ | ● | ◐ | ● | ● |
| Page/layout builder | ● (Lightning App Builder) | ● (Canvas) | ◐ | ● | ◐ | ◐ | ◐ | ◐ | ● |
| Territory management | ● | ● (Enterprise+) | ◐ | ● | ◐ | ● | ● | ◐ | ◐ |
| AI scoring/forecasting | ● (Einstein) | ● (Zia) | ● (Breeze) | ● (Copilot) | ● (Freddy) | ● | ● (Joule) | ◐ | ● |
| Autonomous AI agents | ● (Agentforce, metered) | ◐ (Zia agents) | ● (Breeze agents, credits) | ● (Copilot agents) | ◐ | ◐ | ◐ | ◐ | ◐ |
| QA scorecards / WFM | ○ | ✗ | ✗ | ○ | ◐ | ✗ | ✗ | ✗ | ✗ |
| BPO multi-client isolation | ◐ (via sharing/orgs) | ✗ | ✗ | ◐ (business units) | ✗ | ◐ | ◐ | ◐ | ◐ |
| Field-level security & audit | ● (Shield for advanced) | ● | ◐ | ● | ◐ | ● | ● | ● | ● |
| African data region | ✗ | ✗ | ✗ | ◐ (Azure SA) | ✗ | ◐ (Johannesburg) | ✗ | ✗ | ✗ |
| NGN/local-currency billing | ✗ | ◐ | ✗ | ◐ (partners) | ✗ | ✗ | ✗ | ✗ | ✗ |
| Nigerian e-invoicing (MBS) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Local payments (Paystack/Flutterwave) | ✗ (AppExchange) | ● (integrations) | ◐ (marketplace) | ✗ | ◐ | ✗ | ✗ | ✗ | ✗ |

**Table B — Sales-first, modern and open-source CRMs**

| Capability | Pipedrive | Monday CRM | Odoo CRM | Bitrix24 | Insightly | Copper | Close | Attio | Twenty | EspoCRM | SuiteCRM | Vtiger |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Pipeline UX | ● | ● | ● | ● | ● | ● | ● | ● | ● | ◐ | ◐ | ● |
| Quotes/invoicing | ○ (Smart Docs) | ◐ | ● (ERP) | ● | ◐ | ✗ | ✗ | ✗ | ✗ | ◐ | ● | ● |
| Built-in calling | ◐ | ✗ | ◐ (VoIP) | ● | ✗ | ✗ | ● (power/predictive) | ✗ | ✗ | ◐ | ◐ | ◐ |
| Sequences | ● | ◐ | ◐ | ◐ | ◐ | ◐ | ● | ● | ◐ | ✗ | ✗ | ◐ |
| WhatsApp | ○ | ○ | ◐ | ● | ✗ | ✗ | ○ | ○ | ✗ | ○ | ○ | ● |
| Helpdesk | ✗ | ◐ (monday service) | ● | ● | ○ | ✗ | ✗ | ✗ | ✗ | ● | ● | ● |
| Custom objects | ◐ | ● | ● | ◐ | ● | ◐ | ◐ | ● | ● (runtime) | ● | ● | ● |
| Workflow automation | ● | ● | ● | ● | ● | ◐ | ◐ | ● | ● | ● | ● | ● |
| AI assistant | ● | ● | ◐ | ● | ◐ | ◐ | ● | ● | ● (MCP) | ✗ | ✗ | ◐ |
| Self-host / source | ✗ | ✗ | ● (community) | ◐ (on-prem) | ✗ | ✗ | ✗ | ✗ | ● (AGPL) | ● | ● | ● |

**Takeaway:** no product scores "●" on the combination of WhatsApp-native + dialer/QA/WFM + BPO multi-client isolation + African data residency + NGN billing + MBS e-invoicing. That combination is Kasuwa's positioning.

## 1.6 Zoho vs Salesforce: the gap behind your dual licensing

| Zoho has / does better (Salesforce lacks, charges extra, or is heavier) | Salesforce has / does better (Zoho lacks or is shallower) |
|---|---|
| **Blueprint** (from Professional): visual state-machine process enforcement with mandatory fields and approvals, with no admin coding required\[38\]\[39\] | **Flow + Flow Orchestration + Apex**: cross-object, multi-step, programmatic automation at enterprise scale |
| **Canvas**: drag-and-drop, no-code redesign of record pages per role/region\[40\] | **Lightning App Builder + Experience Cloud**: full custom apps and customer/partner communities |
| **CommandCenter** (Enterprise): customer-journey orchestration across departments\[39\] | **Omni-Channel routing + Service Cloud Voice**: skills/capacity-based routing across voice and digital |
| **Built-in inventory** (quotes, sales orders, purchase orders, invoices) from Professional | **CPQ/Revenue Cloud**: complex pricing, bundles, approvals and subscriptions (separately licensed) |
| **Native WhatsApp and social tab**; SalesIQ live chat; Zoho Voice/PhoneBridge | **Territory Management** with deep hierarchies (sources cite 10+ layers) and territory forecasting\[41\] |
| **Zia anomaly detection** with little configuration\[41\] | **Einstein/Agentforce**: predictive + generative + autonomous agents (metered), Data Cloud |
| **Price**: Enterprise $40 vs Salesforce Enterprise $175. Aaxonix's 2026 mid-market analysis puts the 3-year TCO difference at $600k–$900k per 100 users in Zoho's favour, based on the older $165 Salesforce Enterprise price | **Ecosystem**: AppExchange 7,000+ listings vs Zoho's ~1,000; larger talent pool\[41\] |
| **Suite economics**: CRM Plus $57 bundles marketing, service, analytics; Zoho One per-employee | **Security depth**: Shield (event monitoring, field audit trail, platform encryption), sandboxes, DevOps Center |
| **Fast setup** (days, not the 8–16 weeks typical for Salesforce with consultants)\[38\] | **Advanced forecasting** and customisable KPI tracking; joined reports; CRM Analytics\[42\] |
| Month-to-month billing, no minimum seats\[39\] | Enterprise governance: multiple sandboxes, change sets, release management |

**Kasuwa must ship on day one:** Blueprint-style stage enforcement, Canvas-style layout builder, built-in quotes/orders/invoices, native WhatsApp and SMS, and cheap seats. From Salesforce, it must add routing-grade omnichannel, a Flow-class automation engine, portals, territory management, field-level security and audit, and credible AI agents. These are the features your BPO is currently paying two vendors for.

## 1.7 Africa-specific requirements (research summary)

### Messaging and channels
- **WhatsApp Business Platform (Cloud API):**
  - Per-message template pricing since 1 July 2025.
  - Non-template messages are free since 1 November 2024.
  - From 1 October 2026: service messages are charged at utility/authentication rates, with 1,000 free service messages per number per month, and utility replies inside the 24-hour window become chargeable.
  - Nigeria is one of nine markets with a higher "authentication-international" rate.
  - Meta introduced local-currency billing for eligible businesses on 1 January 2026.
  - Business-initiated WhatsApp calling is unavailable for Nigeria-registered numbers.
  - **Product implications:** a template library with category management, a cost estimator, per-tenant rate cards, and pass-through billing with margin.
- **SMS:**
  - Nigerian routes split into promotional ("Generic") and transactional ("DND") routes.\[43\]
  - Termii documents that Generic-route messages "will not deliver to numbers on Do-Not-Disturb" and that MTN blocks promotional delivery between 8PM and 8AM WAT.\[43\]
  - Sender IDs must be registered (Africa's Talking raises Nigerian sender IDs free).\[44\]
  - Public per-SMS rates from aggregators cluster around ₦6–₦6.50 excluding VAT (bulksmsnigeria.com "from ₦6.49"; esmsafrica.io "from NGN 6.1").\[45\]\[46\] Official Africa's Talking/Termii NGN SMS rates were not published in a retrievable form.
- **USSD (Africa's Talking, Nigeria):**
  - Shared code: free set-up plus NGN 53,750/month maintenance. The postpaid deposit is NGN 100,000. MTN sessions cost NGN 6.50–7.50 per 20 seconds, and Glo NGN 10.90–12.00 per 120 seconds.\[47\]
  - Dedicated code: NGN 70,000/month + 7.5% VAT maintenance, an NCC application fee of NGN 11,500, and NGN 500,000 + VAT for MTN connection.\[47\]
  - USSD is essential for feature-phone customers: surveys, lead capture, balance/status lookups.
- **NCC DND:**
  - Subscribers text "STOP" to 2442 for full DND. The NCC set an 8am–8pm window for operator-generated SMS and fined non-compliant MNOs ₦5 million plus ₦500,000 per day.\[48\]\[49\]\[50\]
  - The NCC has warned it will arrest and prosecute telemarketers who harvest subscriber numbers without consent.\[51\]\[52\]\[53\]
  - **Product implications:** consent capture, DND-aware routing, quiet-hours enforcement and suppression lists.

### Data protection and residency
- **Nigeria (NDPA 2023 + GAID 2025):**
  - The GAID was issued 20 March 2025, effective 19 September 2025, and supersedes the NDPR 2019.\[19\]\[54\]
  - Data Controllers/Processors of Major Importance (DCPMI) include entities processing data of over 200 individuals in six months, tiered Ultra-High/Extra-High/Ordinary-High. They must register, file annual Compliance Audit Returns, run DPIAs signed by a certified DPO, and meet cross-border rules.\[17\]\[55\]
  - Cross-border transfers need an adequacy decision or an NDPC-approved instrument (BCRs/SCCs require Commission approval). Consent-type bases are valid only when tied to jural or fiduciary obligations.\[18\]
  - Penalties reach ₦10 million or 2% of annual gross revenue.\[56\]
  - Kasuwa is a processor for customer tenants and a controller for its own data, so it needs DPA templates, DPIA support, sub-processor lists, residency choices and DSAR tooling.
- **Kenya (DPA 2019):**
  - Registration is mandatory (from July 2022) unless turnover is below KES 5 million **and** the business has fewer than 10 employees. The exemption does not apply to listed sectors including financial services, telecoms, direct marketing and health. Registration is valid 24 months, with fees from KES 4,000 to 40,000.\[57\]\[58\]
  - Section 48 requires proof of safeguards for transfers.\[59\]
  - General Regulations 2021, reg 26, requires processing in Kenya, or at least one serving copy stored in Kenya, for "strategic interest of the state" data (civil registration, elections, public finance, protected systems, education and health).\[60\]\[61\]
  - Maximum penalty is KES 5 million or 1% of prior-year turnover, **whichever is lower**.\[62\]
- **South Africa (POPIA):**
  - Section 72 restricts transfers to countries without adequate protection.\[63\]
  - Section 69 prohibits electronic direct marketing (including SMS, email and automatic calling) without consent unless the person is an existing customer. Non-customers may be approached once for consent.\[64\]\[65\]
  - Administrative fines may not exceed R10 million. The Information Regulator issued its first direct-marketing enforcement notice in February 2024.\[66\]\[67\]
- **Ghana (Act 843, 2012):** section 27(1) requires data controllers to register with the Data Protection Commission. A revised draft law went to consultation in October 2025.\[68\]\[69\]
- **Cloud options:**
  - AWS: Cape Town region (3 AZs) plus a Lagos Local Zone.\[22\]\[23\]
  - Azure: South Africa North/West, with Azure Stack via Liquid C2 in Nigeria/Kenya.\[70\]
  - GCP: Johannesburg.\[23\]
  - Nigerian colocation: Rack Centre, MainOne/Equinix, Galaxy Backbone and others.
  - The Guardian (Nigeria) reports that Nigeria spends an estimated $850 million (about ₦1.18 trillion) a year on offshore data hosting and cloud services. Lynda Saint-Nwafor, MTN Nigeria's Chief Enterprise Business Officer, confirmed the figure.

### Payments, tax, identity, FX
- **Payments:**
  - Paystack: local cards 1.5% + ₦100 (₦100 waived under ₦2,500), capped at ₦2,000; international 3.9% + ₦100.\[71\]\[72\]\[73\]
  - Flutterwave: around 1.4% local. Sources conflict on whether a ₦2,000 cap applies.\[74\]\[75\]\[76\]
  - Also support Monnify virtual accounts (bank transfer), Interswitch, Remita (government/B2G), M-Pesa and MTN MoMo.
- **E-invoicing (Nigeria):**
  - NRS MBS went live 1 August 2025, with the large-taxpayer deadline extended to 1 November 2025. Medium taxpayers go live from 1 July 2026, and emerging/small from 1 July 2027. Timelines are NRS guidelines and may shift,\[20\] and sources differ on enforcement dates.
  - B2B invoices are cleared in real time. B2C invoices are reported within 24 hours. The exchange uses structured XML/JSON over REST with a digital certificate.\[77\] VAT is 7.5%.
  - Non-compliance penalty under NTAA 2025 s.104: ₦200,000 plus 100% of tax due plus interest. Buyers lose input-VAT recovery on uncleared invoices.\[20\]
- **Identity:** NIN/BVN verification via Smile ID, Youverify, Dojah and VerifyMe, needed for financial-services clients and BPO collections/onboarding campaigns.
- **FX:** multi-currency with dated rates and rate-lock on quotes, because NGN volatility makes quote validity and USD-indexed contracts common. Techpoint's September 2026 conversions imply roughly ₦1,350–₦1,400 per US$.\[14\]

### Language, connectivity, pricing tolerance
- **Languages:** English, Nigerian Pidgin, Hausa, Yoruba, Igbo, French (UEMOA/francophone West Africa), Swahili, Arabic (North Africa), Portuguese (Angola/Mozambique), isiZulu/Afrikaans (South Africa). Right-to-left support is needed for Arabic.
- **Connectivity:** intermittent mobile data, expensive bandwidth and power outages call for a low-bandwidth mode, aggressive caching, an offline-first mobile app, compressed payloads and SMS/USSD fallbacks.
- **Pricing tolerance:** local reviewers flag that $39+/user/month is a "budget killer" for Nigerian SMEs.\[25\] Free tiers (Zoho, HubSpot, Mahala) anchor expectations, so local-currency billing, monthly terms and Paystack card/bank-transfer billing are critical.\[78\]

## 1.8 BPO-specific requirements (research summary)

- **Market context:** Knowledge Executive's 2021 Africa GBS Benchmarking and Market Report, via The Guardian Nigeria, valued Nigeria's BPO/CX sector at an estimated $286.8 million, employing 16,540 workers. GBS World, citing the Genesys Contact Centre Blended AI Survey (2020), says most firms employ 51 to 100 call/contact centre agents. Statista projects US$1.23bn by 2029.\[79\] These figures are dated or projected. Your company, as one of the largest operators, likely sits well above the typical firm size, which makes it an ideal design partner and tenant #1.
- **Required capabilities:**
  - Hierarchical tenancy (BPO tenant → client programmes → campaigns/queues) with strict data isolation.
  - Dialer modes: preview, progressive, predictive; abandon-rate controls.
  - Agent scripting with branching.
  - Disposition codes per client.
  - QA scorecards, calibration and coaching.
  - WFM basics: forecasting, shifts, adherence, breaks/aux codes.
  - Real-time wallboards.
  - Per-client SLA reporting and client-facing portals.
  - Recording retention per client contract.
  - PCI DSS v4.0.1 compliance, mandatory since 31 March 2025. Pause-and-resume recording is now considered inadequate where card digits are spoken, so implement DTMF masking/secure payment capture that keeps PAN off the agent leg and out of recordings.\[80\]\[81\]\[82\]

---

# PART 2 — PRODUCT REQUIREMENTS DOCUMENT (PRD)

## 2.1 Document control
- **Product:** Kasuwa (working name; Hausa for "marketplace"), an Africa-first CRM and customer-engagement cloud
- **Owner:** Chief Product Officer · **Status:** v1.0 founding draft · **Date:** September 2026
- **Design partner / tenant #1:** the sponsoring BPO (internal migration off Zoho + Salesforce)

## 2.2 Vision and positioning
**Vision:** every African business, from a Kano distributor to a 3,000-seat Lagos contact centre, runs customer relationships on one platform that speaks its channels, currencies, languages and laws.

**Positioning statement:** For African enterprises, BPOs and growth SMEs frustrated by paying dollar prices for Western CRMs that ignore WhatsApp, USSD, DND, Naira invoicing and local data law, Kasuwa is the CRM and contact-centre cloud built in Africa. It unifies sales, service, marketing and BPO operations with native WhatsApp, telephony, local payments and compliance, at local-currency prices. Unlike Salesforce (deep but expensive and add-on heavy) or Zoho (broad but not contact-centre-grade or BPO-aware), Kasuwa ships the African operating model out of the box.

## 2.3 Problem statement
1. **Feature fragmentation:** the sponsor pays for Zoho CRM and Salesforce because Blueprint/Canvas/inventory/WhatsApp live in one and routing/portals/Flow/territory/AI in the other. This means double licences, double integration and split data.
2. **Western-market assumptions:** incumbents assume email-first B2B, card payments, stable connectivity, US/EU data regions and no telecom DND regime. None supports USSD, NRS MBS e-invoicing, Paystack/MoMo-native billing, or Nigerian identity checks natively.
3. **Cost:** a BPO agent seat across Salesforce Service Cloud Enterprise and a CCaaS seat costs about $290/month in USD at list, before telephony and AI metering. SMEs balk at $39+/user.
4. **BPO blind spot:** mainstream CRMs do not model "one agent, many client programmes, strict isolation, per-client SLAs, client portals."



## 2.4 Target customers and personas

| Segment | Profile | Primary modules |
|---|---|---|
| BPOs / contact centres | 50–5,000 agents, multi-client | Contact centre, dialer, QA, WFM, client portal, ticketing |
| Financial services & fintech | Banks, MFBs, lenders, insurers | KYC, collections campaigns, service, compliance, audit |
| Telecoms, utilities, logistics | High-volume B2C service | Omnichannel inbox, ticketing, USSD, self-service |
| B2B mid-market | Distributors, FMCG, real estate, education | Sales pipeline, CPQ, field sales mobile, e-invoicing |
| SMEs | 1–50 staff, WhatsApp-run | Starter CRM, WhatsApp inbox, payment links, mobile |

| Persona | Needs | Key success signal |
|---|---|---|
| BPO agent (Chidinma, 24, Lagos) | One screen for calls, WhatsApp, script, disposition; works on shaky bandwidth | Handles more contacts per hour with fewer clicks |
| Supervisor (Musa) | Live wallboard, barge/whisper, adherence, queue alerts | SLA met per client, fewer escalations |
| QA analyst (Ngozi) | Random/targeted sampling, scorecards, calibration, coaching | Evaluations per day, calibration variance |
| Sales rep (Tunde) | Pipeline, WhatsApp follow-ups, quotes in NGN, mobile offline | Time-to-quote, win rate |
| Sales manager (Aisha) | Forecast, coaching, territory, approvals | Forecast accuracy |
| Marketer (Kwame, Accra) | Segments, WhatsApp/SMS/email journeys, consent | Cost per lead, opt-in compliance |
| Support agent (Wanjiru, Nairobi) | Tickets, SLAs, KB, AI suggestions | First contact resolution |
| Admin (Emeka) | No-code config, permissions, audit, integrations | Time to deploy change |
| C-level (CEO/CFO) | Revenue, cost-to-serve, client profitability | Dashboard adoption |
| BPO client stakeholder (bank CX head) | Real-time SLA, recordings, QA results for their programme only | Portal logins, report downloads |
| SME owner (Mama Ada, Onitsha) | Simple WhatsApp CRM, payment links, cheap | Weekly active use, paid conversion |

## 2.6 Competitive positioning
- **Versus Salesforce:** comparable core platform concepts (metadata objects, flows, FLS, portals) at roughly a quarter of the price. Omnichannel and telephony are included, not add-ons. AI is metered transparently in local currency, and African residency is available.
- **Versus Zoho:** contact-centre-grade voice/dialer/QA/WFM, BPO tenancy, stronger enterprise security, Nigerian compliance (MBS, DND, NDPA), and local support/implementation.
- **Versus HubSpot:** cheaper seats and no onboarding fees; built for voice and WhatsApp-heavy service, not inbound-marketing-first.
- **Versus CCaaS (Genesys/NICE/Five9/Talkdesk):** CRM data model included, lower minimums (Genesys's $2,000/month minimum excludes smaller BPOs), and African carrier integrations.
- **Versus local CRMs:** enterprise-grade security, multi-tenancy, contact centre, marketplace and AI.

## 2.7 Module list and prioritised requirements

Priority: **P0** = MVP (must), **P1** = v1 (should), **P2** = v2 (could).

### M1. Platform & tenancy
- P0: Multi-tenant org model. Org contains Business Units, which contain Client Programmes (BPO) and Teams. Programme-level data partitioning is enforced at the database (RLS) and API layers.
- P0: Tenant provisioning, custom subdomain, region selection (ZA primary, NG local cell), trial and plan limits.
- P0: White-label: logo, colours, custom domain, email sender domain, portal branding.
- P1: Sandboxes (config copy, masked data), config deployment between environments.
- P2: Reseller/partner tenancy (partners manage sub-tenants and billing).

### M2. Security & identity
- P0: Email/password with MFA (TOTP, SMS OTP fallback, WebAuthn), SSO via SAML 2.0 and OIDC (Google, Microsoft Entra), session policies, IP allowlists.
- P0: RBAC: roles and hierarchy, profiles, permission sets, object CRUD, field-level security, record sharing rules, programme scoping.
- P0: Immutable audit log (logins, config changes, record views of sensitive fields, exports, recording playback).
- P1: SCIM provisioning, delegated admin, data masking for non-production, BYOK encryption for enterprise.
- P2: Event monitoring/UEBA-style anomaly alerts (mass export, off-hours access).

### M3. Core CRM records
- P0: Leads, contacts, accounts, deals, products, activities, notes, attachments. Account hierarchies. 360° timeline (calls, WhatsApp, SMS, email, tickets, payments).
- P0: Lead capture: web forms, WhatsApp click-to-chat, missed-call capture, CSV import, API.
- P0: Assignment rules (round-robin, load-balanced, territory, language skill), dedup rules and merge.
- P0: Nigerian/African fields: phone normalisation (E.164, network detection MTN/Airtel/Glo/9mobile/T2), state/LGA address model, NIN/BVN (tokenised), preferred channel and language.
- P1: Enrichment (company registry/CAC lookups where available), relationship maps, households.
- P2: Map views, route planning for field sales.

### M4. Sales pipeline, forecasting, territories
- P0: Multiple pipelines, Kanban, stage probabilities, **stage gating (Blueprint-equivalent)** with required fields, checklists and approvals per transition, deal rotting alerts.
- P1: Forecasting (categories, quotas, rollups by hierarchy/territory, AI forecast), territory models with rules.
- P2: Revenue splits, guided selling playbooks, deal rooms.

### M5. Products, quotes, CPQ, invoicing & payments
- P0: Product catalogue, price books per currency, quotes with PDF templates, discount approvals, payment links (Paystack, Flutterwave) with webhook reconciliation.
- P1: Sales orders, invoices, VAT 7.5% and multi-tax rules, **NRS MBS e-invoicing clearance** (B2B real-time, B2C 24-hour reporting) via accredited provider or direct API, QR code on invoice, FX rate-lock on quotes, recurring billing (Paystack subscriptions), M-Pesa/MTN MoMo collection.
- P2: Full CPQ (bundles, configuration rules), Remita for B2G, e-signature native.

### M6. Activities, calendar, tasks
- P0: Tasks, calls, meetings, reminders, Google/Microsoft calendar sync, booking pages with WhatsApp confirmation.
- P1: Field check-in with geolocation and offline capture; cadences.

### M7. Email & sequences
- P0: Gmail/Microsoft 365 two-way sync, templates, tracking, shared inboxes.
- P1: Multichannel sequences (email → WhatsApp template → call task → SMS), throttling, reply detection, quiet hours.

### M8. Omnichannel inbox
- P0: WhatsApp Cloud API (multi-number, template management and category tracking, media, interactive buttons/lists, 24-hour window indicator, cost estimator). SMS two-way (Africa's Talking, Termii, Infobip, Twilio) with sender IDs, DND/transactional route selection. Email. Web chat widget. Unified threading on contact.
- P0: Routing: queues, skills (language, product, client programme), capacity, SLAs, canned responses, internal notes, transfer.
- P1: Facebook Messenger, Instagram DM, Telegram, TikTok (where APIs permit), USSD session builder (menus → CRM actions), chatbot builder (no-code + Claude-powered).
- P2: X/Twitter DMs, Google Business Messages successors, RCS.

### M9. Telephony & contact centre
- P0: WebRTC softphone in browser. Inbound IVR builder (visual), queues, ACD, click-to-call, call recording (dual-channel), voicemail, transfers/conference, dispositions, wrap-up timers.
- P0: Dialer: preview and progressive modes, DND/consent suppression, calling-hours enforcement per country, retry rules, local caller ID.
- P0: PCI: DTMF masking/secure pay IVR via integration; automatic recording suppression during payment capture.
- P1: Predictive dialer with abandon-rate cap, AMD (answering machine detection), callback scheduling, whisper/barge/monitor, live transcription.
- P2: Speech analytics, voice bots, WhatsApp calling where permitted.

### M10. Agent scripting & disposition
- P0: Visual script builder with branching, variables, embedded forms that write to CRM fields, per-programme disposition trees, mandatory compliance statements.
- P1: Script A/B versions, AI-suggested next line.

### M11. Supervisor, QA & WFM
- P0: Real-time wallboard (per programme: calls waiting, ASA, AHT, SLA %, abandon %, agents by state).
- P1: QA scorecards (weighted sections, auto-fail items), random/targeted sampling, calibration sessions, coaching tasks, agent disputes. AI auto-scoring of 100% of interactions.
- P1: WFM-lite: shift schedules, aux/break codes, adherence, intraday alerts, Erlang C staffing calculator.
- P2: Forecasting from history, schedule optimisation, shift bidding, integration to payroll/HR.

### M12. Ticketing, knowledge base & self-service
- P0: Tickets with status, priority, SLA policies (business hours with Nigerian public holidays), escalations, macros, CSAT via WhatsApp/SMS.
- P1: Knowledge base (multilingual, versioned, approval), customer portal, community Q&A, AI answer bot with RAG.
- P2: Field service (work orders, technicians).

### M13. Marketing
- P1: Segments (rule builder), WhatsApp/SMS/email campaigns, journeys, forms, landing pages, UTM attribution, consent and preference centre, lead scoring rules.
- P2: A/B tests, events, social publishing, web tracking.

### M14. Workflow & automation
- P0: Record-triggered and scheduled workflows (conditions → actions: update, create, notify, send WhatsApp/SMS/email, webhook, assign), approval processes (multi-step).
- P1: Visual flow builder with branches, loops, waits and sub-flows; custom code actions (sandboxed TypeScript); cross-module orchestration (CommandCenter-equivalent).
- P2: Process mining and flow analytics.

### M15. Customisation & app builder
- P0: Custom fields (text, number, currency, date, picklist, multi-select, lookup, formula, rollup, phone, NIN), custom objects, page layout builder (Canvas-equivalent), validation rules, record types.
- P1: Low-code app builder (custom tabs, list/record page components), custom buttons, related lists, per-role layouts.
- P2: Extension SDK (TypeScript apps in UI and server, like Twenty's apps framework), marketplace publishing.

### M16. Reporting, dashboards & analytics
- P0: Report builder (tabular, summary, matrix), dashboards, scheduled email/WhatsApp PDF delivery, per-programme SLA reports.
- P1: Joined reports, custom metrics, cohort/funnel analysis, data export to warehouse (BigQuery/Snowflake/Postgres), natural-language queries (Claude).
- P2: Embedded analytics for client portals, predictive dashboards.

### M17. AI layer ("Kasuwa Intelligence")
- P0: Conversation and call summaries, WhatsApp/email reply drafting (tone, language incl. Pidgin), record summaries.
- P1: Lead/deal scoring, next-best-action, real-time agent assist (knowledge surfacing, compliance prompts), auto-QA, natural-language report builder.
- P2: Autonomous AI agents (service resolution on WhatsApp, SDR follow-ups, collections reminders) with human-in-the-loop policies and per-resolution pricing.

### M18. Client portal (BPO)
- P0: Client stakeholder login scoped to their programme(s): live SLA dashboard, reports, ticket view.
- P1: Recording playback (permissioned, watermarked, audit-logged), QA results, invoice/usage statements, approvals of scripts.

### M19. Mobile
- P0: PWA with offline read of recent records and queued writes; low-bandwidth mode.
- P1: React Native (Expo) apps: offline sync, mobile dialer/softphone, WhatsApp inbox, check-in, card scan, push.

### M20. Integrations & marketplace
- P0: Public REST API, webhooks, API keys/OAuth apps, Zoho and Salesforce importers (objects, fields, records, attachments), Google/Microsoft, Paystack/Flutterwave.
- P1: GraphQL API, Zapier/Make connectors, Smile ID/Youverify/Dojah/VerifyMe, Slack/Teams, Zoho Books/QuickBooks/Sage, M-Pesa/MTN MoMo, MCP server for AI assistants.
- P2: Public marketplace with revenue share, partner certification.

### M21. Data management
- P0: Import wizard with mapping templates and dedupe, export (subject to permission and audit), mass update, recycle bin (30 days).
- P1: Data quality scores, scheduled backups export, DSAR (access/erase) workflows.

### M22. Collaboration & gamification
- P1: Record feed, @mentions, team chat on records, Slack/Teams notifications.
- P2: Leaderboards, targets, badges, contests (important for BPO floors and field sales).

### M23. Billing & subscription (Kasuwa's own)
- P0: Plans, seats, usage meters (WhatsApp, SMS, minutes, AI credits, storage), NGN/GHS/KES/ZAR/USD billing, Paystack/Flutterwave card and bank transfer, VAT invoices through MBS for Nigerian customers, dunning.

## 2.8 Key user stories and acceptance criteria

**US-1 BPO agent handles an inbound call for a specific client programme**
*As an agent assigned to Programme A (Bank X), I want the call screen to show the caller's record, the programme script and dispositions so I can resolve the call without switching tools.*
- AC1: On ring, the softphone shows a screen-pop within ≤1.5s (p95) with matched contact (by E.164), last 5 interactions, open tickets, and the Programme A script.
- AC2: The agent cannot search, view or open records from Programme B, even via global search or URL manipulation (verified by automated isolation tests).
- AC3: Call ends → wrap-up timer starts (configurable) → disposition is mandatory → record updated → wrap-up logged in adherence.
- AC4: If the customer initiates card payment, the agent triggers secure capture; the recording shows a redacted segment; PAN never appears in audio, transcript or logs.

**US-2 Supervisor monitors SLA per client**
- AC1: Wallboard refreshes ≤3s latency; shows SLA % (e.g., 80/20), ASA, AHT, abandon % per programme; thresholds turn amber/red.
- AC2: Supervisor can listen, whisper or barge on any active call in their programmes; every action is audit-logged.

**US-3 Sales rep sends a quote in Naira and collects payment**
- AC1: Quote uses NGN price book; FX-indexed items show locked rate and expiry date.
- AC2: Discounts above threshold route to manager approval (WhatsApp and in-app notification).
- AC3: Quote PDF and a Paystack payment link are sent on WhatsApp via approved utility template; payment webhook marks invoice paid and moves the deal to "Won – Paid".
- AC4: For MBS-scoped tenants, the invoice is cleared with NRS before issue; the IRN/QR is printed; failures queue with retry and alert.

**US-4 Marketer runs a compliant WhatsApp + SMS campaign**
- AC1: Segment builder excludes contacts without marketing consent and (for SMS promotional route) DND-registered numbers.
- AC2: Cost estimate shows per-message Meta rate by recipient country and total in tenant currency before send.
- AC3: Sends outside 8am–8pm recipient local time are blocked for promotional content (configurable per country).
- AC4: Opt-out keywords (STOP, "Comot", localised equivalents) update consent within 60s.

**US-5 Admin replicates a Zoho Blueprint process**
- AC1: Admin builds stages and transitions visually; each transition can require fields, attachments, checklist items, approvals and time limits.
- AC2: Users only see valid next transitions; API enforces the same rules.
- AC3: Zoho importer maps Blueprint states to Kasuwa stages with a diff report.

**US-6 QA analyst evaluates interactions**
- AC1: Sampling rules select N% of calls/chats per agent per week, stratified by disposition.
- AC2: Scorecard supports weighted sections, auto-fail, comments at timestamp; agent can acknowledge or dispute within 72h.
- AC3: AI pre-scores; analyst accepts/overrides; variance tracked for calibration.

**US-7 Client stakeholder views their programme**
- AC1: Portal login via SSO or MFA; sees only assigned programme data.
- AC2: Recording playback is permission-gated, watermarked with viewer identity, and audit-logged; downloads disabled by default.

**US-8 SME owner on poor connectivity**
- AC1: In low-bandwidth mode, the home screen loads <150KB after first visit; images deferred; lists paginate at 25.
- AC2: Offline edits queue and sync with conflict resolution (field-level last-writer-wins, with a conflict prompt for key fields).

## 2.9 Africa-first requirements (cross-cutting)
- Channels: WhatsApp-first composer everywhere a message can be sent; SMS fallback; USSD for feature phones; missed-call ("flash") lead capture.
- Compliance: NDPA/GAID consent records with lawful basis; DPIA templates; DCPMI registration helper for tenants; DND and quiet hours; POPIA s.69 consent mode for South Africa; Kenya localisation option.
- Money: NGN/GHS/KES/ZAR/XOF/XAF/EGP/USD; dated FX rates; rate-lock on quotes; kobo-precision integer money; Paystack/Flutterwave/Monnify/MoMo/M-Pesa.
- Tax: VAT 7.5% (Nigeria) and country tax profiles; MBS e-invoicing; WHT fields on invoices.
- Language: UI in English, French, Pidgin, Hausa, Yoruba, Igbo, Swahili, Portuguese, Arabic (RTL). AI drafting in these languages with human review. Name handling (multiple given names, no forced "last name").
- Calendars: public holiday calendars per country (including movable Islamic holidays), business hours per programme.
- Connectivity: low-bandwidth mode, offline mobile, resumable uploads, image compression, SMS-based OTP fallback.

## 2.10 BPO requirements (cross-cutting)
- Hierarchy: BPO tenant → Client → Programme → Campaign/Queue → Team → Agent; agents can be multi-skilled across programmes but see only the active programme's data per interaction.
- Per-programme configuration: scripts, dispositions, SLAs, business hours, retention periods, recording rules, QA forms, branding for client portal, billing rates (per seat, per minute, per contact, per outcome).
- Client billing: usage statements per programme (talk minutes, contacts handled, WhatsApp messages), exportable to the BPO's invoicing.
- Retention: recordings/transcripts per programme policy (e.g., 90 days–7 years), legal hold, automatic purge with certificate.
- PCI: secure payment capture, no PAN in recordings, transcripts, screens or logs; segmented CDE handled by certified partner.

## 2.11 Multi-tenancy and white-label requirements
- Tiered isolation: **Pooled** (shared DB, RLS) for SME/mid-market; **Bridge** (dedicated schema or database within a shared cluster) for regulated tenants; **Silo** (dedicated cell: DB, workers, storage, optionally in Nigeria) for banks/government/large BPOs.
- Noisy-neighbour controls: per-tenant rate limits, queue quotas, query timeouts.
- White-label: full theming, custom domain with automatic TLS, custom email/SMS sender, hide Kasuwa branding (Enterprise), branded mobile app build (P2).

## 2.12 Security & compliance requirements
- Encryption: TLS 1.2+ in transit; AES-256 at rest; field-level encryption for NIN/BVN/sensitive fields with per-tenant keys (KMS); BYOK for Silo.
- Certifications roadmap: ISO/IEC 27001, SOC 2 Type II, PCI DSS scope minimised via certified payment partner; NDPC registration as DCPMI; annual CAR filing.
- Privacy tooling: consent ledger, purpose tags, retention policies, DSAR workflow, sub-processor register, DPA templates, cross-border transfer register (country, mechanism, NDPC approval reference).
- Secure SDLC: SAST/DAST, dependency scanning, secrets scanning, pen test before GA and annually, bug bounty (P2).

## 2.13 Non-functional requirements

| Area | Requirement |
|---|---|
| Availability | 99.9% monthly (Pooled), 99.95% (Silo); telephony media path 99.95% |
| Performance | p95 API <300ms for record reads; list views <800ms at 1M records/tenant; screen-pop ≤1.5s; wallboard ≤3s |
| Scalability | 50,000 concurrent users; 5,000 concurrent calls per region; 20M messages/day; tenants to 50M records |
| RPO/RTO | RPO ≤5 min (PITR), RTO ≤1h (Pooled), ≤4h full region failover |
| Low bandwidth | Core agent workspace usable at 256 kbps with 300ms latency; initial JS <300KB gzipped for critical path; Opus codec for WebRTC with FEC |
| Offline | Mobile: last 30 days of assigned records offline; queued writes; conflict resolution |
| Localisation | All strings externalised (ICU); locale-aware number/currency/date; RTL support |
| Accessibility | WCAG 2.2 AA |
| Data residency | Region per tenant (ZA default; NG cell; KE option); backups remain in-region |
| Observability | Tenant-tagged traces/metrics/logs; per-tenant health dashboards |

## 2.14 Pricing & packaging strategy
Principles: price in local currency; monthly and annual; per-seat for humans, usage for messages/minutes/AI; no onboarding fees for self-serve; pass-through channel costs with transparent margin.

| Plan | Target | Indicative price (NGN/user/month, annual) | Includes |
|---|---|---|---|
| Free | Micro-SMEs | ₦0 (up to 3 users) | Contacts, 1 pipeline, WhatsApp inbox (1 number), mobile |
| Starter | SMEs | ₦7,500–₦10,000 | Multiple pipelines, quotes, payment links, basic workflows, 2 WhatsApp numbers |
| Growth | Mid-market | ₦20,000–₦25,000 | Stage gating, custom objects, sequences, ticketing, reports, API |
| Business | Larger teams | ₦40,000–₦45,000 | Territories, approvals, forecasting, SSO, sandboxes, AI assist, e-invoicing |
| Enterprise | Regulated/large | Custom (from ~₦65,000) | Silo/NG residency, BYOK, advanced audit, SLA 99.95%, dedicated CSM |
| Contact Centre add-on | BPOs/support | ₦30,000–₦55,000 per agent | Softphone, dialer (predictive at higher tier), wallboards, QA, WFM-lite, client portal |

- Usage: WhatsApp at Meta rate + 10–15% margin; SMS/minutes at carrier cost + margin; AI credits (e.g., ₦5,000 per 1,000 credits), with fair-use included per plan.
- FX note: at the roughly ₦1,370/US$ implied by September 2026 conversions, Growth at ₦22,000 ≈ $16. That is below Zoho Professional's monthly price and a small fraction of Salesforce Enterprise's $175. Review prices quarterly against FX and CPI, and index Enterprise contracts with caps.
- Regional price lists in GHS, KES, ZAR, XOF (not simple conversion; purchasing-power adjusted).
- Launch offers: "Switch from Zoho/Salesforce" migration credits; BPO pilot pricing per programme.

## 2.15 Go-to-market notes
- **Phase A:** the sponsor BPO as tenant #1, then its client base: banks, telcos and fintechs whose programmes it runs can be offered the client portal and then full CRM.
- **Phase B:** Nigerian mid-market via implementation partners (Zoho/Salesforce consultancies), with a Zoho/Salesforce migration toolkit as the wedge. Also the fintech and lending ecosystem (collections + KYC).
- **Phase C:** Ghana, Kenya and South Africa via local partners, with francophone West Africa (Côte d'Ivoire, Senegal) after French localisation and XOF billing.
- **Channels:** direct enterprise sales, partner programme (20–30% margin), self-serve PLG for SMEs with WhatsApp-based onboarding, and CPaaS partner co-selling (Africa's Talking, Termii, Infobip).
- **Proof points:** published NDPA compliance pack, PCI-aligned voice payments, and a case study of the sponsor's licence savings.

## 2.16 Success metrics / KPIs
- Business: ARR, paid seats, net revenue retention (target ≥110%), gross margin (≥70% blended after channel pass-through), CAC payback .
- Adoption: WAU/MAU ≥60%; % of agent interactions in Kasuwa.
- Operational (BPO): AHT change, SLA attainment, QA coverage (from sample to 100% AI-scored), agent occupancy.
- Product quality: p95 latency, uptime, sev-1 incidents/quarter, isolation test pass rate (100%).
- Compliance: DSARs closed within statutory time, zero reportable breaches, audit findings closed.


# PART 3 — TECHNICAL IMPLEMENTATION PLAN

## 3.1 Architecture decision: modular monolith first

**Decision:** a TypeScript **modular monolith** with a small number of separately deployed runtime processes (API, workers, realtime gateway, media/telephony, AI gateway). Microservices are not used initially.

**Rationale:**
1. A team of about 12 with Claude Code moves fastest in one repo, one language and one deployable, and Claude Code performs best when it can see types end-to-end.
2. CRM domains are highly relational (records, permissions, workflows touch everything). Premature service boundaries create distributed transactions and permission-check duplication.
3. Boundaries are enforced in code (Nx module boundaries, lint rules, no cross-module DB access), so modules can later be extracted.
4. Telephony media and real-time messaging are genuinely different workloads and **are** separate from day one.

**Reference:** Twenty (open-source CRM) uses NestJS + PostgreSQL + Redis/BullMQ in an Nx monorepo with a metadata-driven, runtime-generated API. This validates the stack. Kasuwa diverges on tenancy (pooled RLS instead of schema-per-workspace) to scale to thousands of SME tenants.

## 3.2 Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) everywhere | One language for Claude Code, shared types |
| Web front-end | Next.js (App Router) + React, TanStack Query, Tailwind + Radix/shadcn-based design system | SSR for portals, fast SPA workspace, Claude Design output maps cleanly to React/Tailwind |
| API | NestJS (modular), REST (OpenAPI) + GraphQL (P1), tRPC internal optional | Structure, DI, guards for RBAC |
| ORM / DB access | Drizzle or Kysely (SQL-first) + raw SQL for metadata engine | Predictable SQL, RLS-friendly |
| Primary DB | PostgreSQL 16 (Amazon RDS/Aurora or Azure Flexible Server), RLS, JSONB, partitioning | Relational core + flexible custom fields |
| Cache / queues | Redis (ElastiCache) + BullMQ; later Kafka/Redpanda for event streaming | Jobs, rate limits, pub/sub |
| Event bus | Transactional outbox → Redis Streams (MVP) → Kafka (v1+) | Reliable workflow triggers, webhooks, analytics |
| Search | OpenSearch (per-tenant index aliases, filtered by programme) | Global search, dedup candidate matching |
| Object storage | S3 (Cape Town) / MinIO in local cells | Attachments, recordings (SSE-KMS) |
| Realtime | WebSocket gateway (NestJS + Socket.IO or uWebSockets) with Redis adapter | Inbox, wallboards, presence |
| Telephony | FreeSWITCH cluster (media, IVR, recording, dialer), Kamailio SIP proxy, rtpengine; SIP trunks from licensed Nigerian/Kenyan carriers; Twilio/Africa's Talking voice as alternates; WebRTC via SIP.js | Control of dialer logic, cost, local interconnect |
| Messaging | WhatsApp Cloud API (direct Meta or BSP), SMS/USSD via Africa's Talking, Termii, Infobip, Twilio behind a provider abstraction | Redundancy, least-cost routing |
| Analytics | ClickHouse (events, interactions, call metrics) + materialised Postgres views for operational reports | Fast wallboards and SLA aggregates |
| AI | Claude API (Anthropic) through an internal AI gateway; pgvector (MVP) → OpenSearch k-NN for RAG | Summaries, drafting, agent assist, agents |
| Auth | Own auth service in the monolith (argon2id, WebAuthn, TOTP) + SAML/OIDC (e.g., BoxyHQ/Ory Polis-style SAML bridge) | Enterprise SSO |
| Mobile | Expo (React Native) + WatermelonDB/SQLite for offline; PWA first | Code sharing, offline sync |
| Infra | Kubernetes (EKS/AKS) with Helm/Argo CD; Terraform | Portable across AWS/Azure/local cells |
| Observability | OpenTelemetry → Grafana (Tempo/Loki/Mimir) or Datadog; Sentry | Tenant-tagged tracing |

## 3.3 Tenancy and isolation model

- **Hierarchy:** `tenant` → `business_unit` → `programme` (BPO client programme; for non-BPO tenants a default programme) → `team` → `user`.
- **Every row** carries `tenant_id` and (for programme-scoped objects) `programme_id`.
- **Postgres RLS:** each request opens a transaction and sets `SET LOCAL app.tenant_id`, `app.programme_ids`, `app.user_id`. Policies enforce `tenant_id = current_setting('app.tenant_id')::uuid AND (programme_id IS NULL OR programme_id = ANY(current_setting('app.programme_ids')::uuid[]))`. The application DB role has no BYPASSRLS; migrations use a separate role.
- **Defence in depth:** NestJS guards check object/field permissions. The repository layer injects tenant filters. OpenSearch queries always include tenant/programme filters via a mandatory query wrapper. S3 keys are prefixed `tenant/{id}/programme/{id}/` with IAM conditions for Silo tenants.
- **Isolation tests:** a dedicated CI suite creates two tenants and two programmes and attempts cross-access through every API route (auto-generated from OpenAPI), search, exports, webhooks and file URLs. Build fails on any leak.
- **Cells:** a "cell" is a full deployment (API, workers, DB, Redis, search, storage). Pooled tenants live in cell `za-1`. Silo tenants get their own cell, which can be in a Lagos data centre (Rack Centre/MainOne) or the AWS Lagos Local Zone for latency-sensitive compute. A global control plane (tenant directory, billing, auth routing) maps tenants to cells.

## 3.4 Data model

### Core entities (simplified)
```
tenant(id, name, region_cell, plan, currency_default, locale_default, status)
business_unit(id, tenant_id, name)
programme(id, tenant_id, bu_id, client_name, sla_policy_id, retention_policy_id, branding_json)
user(id, tenant_id, email, phone_e164, locale, status, mfa_json)
role(id, tenant_id, name, parent_role_id)       -- hierarchy
permission_set(id, tenant_id, name, object_perms_json, field_perms_json, system_perms_json)
user_programme(user_id, programme_id, skills[])  -- BPO assignment
account(id, tenant_id, programme_id, name, parent_account_id, industry, custom jsonb, owner_id)
contact(id, tenant_id, programme_id, account_id, given_names, family_name, display_name, phones jsonb, emails jsonb, preferred_channel, preferred_language, consent_state jsonb, nin_token, bvn_token, custom jsonb)
lead(id, ..., source, status, score, custom jsonb)
deal(id, ..., pipeline_id, stage_id, amount_minor bigint, currency, fx_rate_locked numeric, close_date, custom jsonb)
pipeline(id, tenant_id, object, name) / stage(id, pipeline_id, name, probability, order)
stage_transition(id, pipeline_id, from_stage, to_stage, requirements jsonb, approval_process_id)
product / price_book / price_book_entry(currency, unit_price_minor)
quote / quote_line / invoice / invoice_line / payment(provider, provider_ref, status)
einvoice_submission(invoice_id, irn, qr_payload, status, provider_response jsonb)
activity(id, type[task|call|meeting|note], related_type, related_id, due_at, ...)
conversation(id, tenant_id, programme_id, contact_id, channel, channel_account_id, status, queue_id, assignee_id, window_expires_at)
message(id, conversation_id, direction, type, body, template_id, provider_msg_id, cost_minor, currency, status)
call(id, tenant_id, programme_id, contact_id, direction, campaign_id, queue_id, agent_id, started_at, answered_at, ended_at, disposition_id, recording_id, pci_redacted bool)
recording(id, storage_key, duration, channels, retention_until, legal_hold)
campaign(id, programme_id, type[dialer|whatsapp|sms|email], mode[preview|progressive|predictive], pacing jsonb, calling_windows jsonb)
script / script_version(graph jsonb) / disposition(id, programme_id, code, category)
qa_form / qa_evaluation(score, sections jsonb, auto_fail, ai_score, status)
shift / schedule_assignment / agent_state_event(state, reason_code, at)
ticket(id, ..., sla_policy_id, first_response_due, resolution_due, status, priority)
kb_article(id, locale, version, status, body, embedding_ref)
consent_record(contact_id, purpose, channel, lawful_basis, source, captured_at, evidence jsonb)
audit_event(id, tenant_id, actor_id, action, object, record_id, field, before, after, ip, at) -- append-only, partitioned monthly
```

Money is stored as `amount_minor bigint` + ISO currency. FX rates are held in `fx_rate(date, base, quote, rate, source)`.

### Metadata layer (custom objects/fields, Salesforce-style)
```
object_def(id, tenant_id, api_name, label, plural_label, is_custom, programme_scoped, storage_mode[standard|generic], features jsonb)
field_def(id, tenant_id, object_id, api_name, label, type, required, unique, default, picklist_values jsonb, lookup_object_id, formula_expr, rollup_spec jsonb, indexed bool, encrypted bool, fls jsonb)
layout_def(id, tenant_id, object_id, record_type_id, role_ids[], definition jsonb)  -- Canvas-equivalent
validation_rule(id, object_id, expression, error_message, active)
record_type(id, object_id, name, picklist_overrides jsonb)
custom_record(id, tenant_id, programme_id, object_id, name, data jsonb, owner_id, created_at, updated_at)  -- partitioned by hash(tenant_id)
```

- **Storage strategy:**
  - Custom fields on standard objects live in the `custom jsonb` column.
  - Custom objects live in `custom_record` (generic table, `data jsonb`).
  - When admins mark a field "indexed/filterable", the metadata service creates a partial expression index `ON custom_record ((data->>'field_x')) WHERE tenant_id = ... AND object_id = ...` (bounded by plan limits) and mirrors the field to OpenSearch.
  - Silo tenants may opt into **materialised columns** (DDL per tenant) for heavy objects.
- **Formula engine:** a safe expression language (parsed to AST; functions like IF, CASE, TEXT, DATEDIFF, CURRENCYCONVERT). It is evaluated in TypeScript for validation and UI, and compiled to SQL for reports where possible.
- **Runtime API generation:** the metadata cache (Redis, versioned per tenant) drives dynamic OpenAPI/GraphQL schemas per tenant (as Twenty does), plus Zod validators for writes.

## 3.5 API design
- **REST (P0):** `/api/v1/objects/{apiName}` CRUD, `/query` (filter DSL), `/bulk` (async jobs, CSV/JSONL), `/composite` (multi-op transaction). Also `/metadata/*`, `/conversations`, `/calls`, `/campaigns`, `/webhooks`.
  - Cursor pagination and ETags/If-Match for optimistic concurrency.
  - Idempotency-Key header on POSTs.
  - Rate limits per tenant/app.
- **GraphQL (P1):** per-tenant schema generated from metadata, persisted queries for mobile (low bandwidth), and subscriptions for inbox/wallboard.
- **Webhooks:** outbox-driven, HMAC-signed, retries with exponential backoff, dead-letter queue, replay UI. Events are `record.created|updated|deleted`, `conversation.*`, `call.*`, `payment.*`, `einvoice.*`.
- **Auth for apps:** OAuth 2.1 (authorization code + PKCE), scoped tokens, per-app installation per tenant; API keys for server-to-server.
- **MCP server (P1):** expose permission-respecting tools (search records, create task, draft reply) so customers' AI assistants can act on Kasuwa data, a feature Twenty already ships.
- **Versioning:** URL major version; additive changes only; deprecation headers with a 12-month policy.

## 3.6 Workflow and automation engine
- **Triggers:** record events (from the outbox), schedules (cron per tenant timezone), inbound messages/calls, webhooks, manual/button, approval outcomes.
- **Definition:** JSON graph (nodes: condition, action, wait/delay, wait-for-event, branch, loop, sub-flow, approval, code step), versioned. Editing creates a new version, and in-flight runs continue on their version.
- **Execution:** a durable execution engine. For MVP, use BullMQ with a persisted `flow_run`/`flow_step` state machine. At v1, evaluate Temporal (self-hosted) for long waits, retries and human-in-the-loop steps. Idempotent actions with step-level retries; per-tenant concurrency limits; loop/recursion guards (max depth, max executions per record per hour).
- **Blueprint-equivalent:** stage transitions are a special flow type that is enforced synchronously in the write path (API rejects invalid transitions) and exposes "available transitions" to the UI.
- **Approvals:** multi-step, parallel/serial, delegate, escalate on timeout, approve via WhatsApp interactive buttons (signed, expiring tokens) or in-app.
- **Code steps (P1):** sandboxed TypeScript in isolated V8 isolates (e.g., isolated-vm) with CPU/memory/time limits and an allowlisted SDK.

## 3.7 Omnichannel messaging architecture
```
Inbound: Meta webhook / CPaaS webhook → Ingress (signature verify, dedupe by provider_msg_id)
       → normalise to Message envelope → resolve tenant by channel_account → contact match (E.164)
       → conversation upsert (window_expires_at) → routing engine (queue, skills, capacity)
       → realtime push to agent → outbox events (workflows, analytics)
Outbound: Composer → policy checks (consent, DND, quiet hours, 24h window/template requirement, cost)
        → provider adapter (WhatsApp Cloud API / Africa's Talking / Termii / Infobip / Twilio / SMTP)
        → status callbacks (sent/delivered/read/failed) → cost ledger (usage billing)
```
- **Provider abstraction:** a `ChannelProvider` interface (`send`, `parseWebhook`, `templates`, `capabilities`). Least-cost and failover routing for SMS by network (MTN/Airtel/Glo/T2) and route type (transactional vs promotional).
- **WhatsApp specifics:**
  - Embedded signup for tenants to connect their WABA.
  - Template sync and category tracking.
  - Per-country rate cards loaded from config (updated when Meta publishes changes such as the 1 October 2026 service-message pricing).
  - 24-hour window timers, and quality-rating/messaging-limit monitoring.
- **USSD:** a session state machine (Redis, TTL aligned to operator session timeout) plus a menu builder; menu nodes map to CRM actions (create lead, check ticket status).
- **Routing engine:** queue selection by programme and skills; push- or pull-based assignment; capacity units per channel (e.g., 1 call or 4 chats); SLA timers with escalation events.

## 3.8 Telephony architecture
- **Components:**
  - Kamailio (SIP edge, registrar, load balancing) and rtpengine (media relay, SRTP↔RTP, recording forking).
  - FreeSWITCH cluster (IVR, queues/ACD via `mod_callcenter` or custom, conferencing, recording, dialer execution).
  - A Dialer Service (TypeScript) that decides pacing and instructs FreeSWITCH via ESL.
  - WebRTC agents via SIP.js over WSS, with the Opus codec for low bandwidth.
- **Carriers:** SIP trunks from licensed Nigerian operators/aggregators and Kenyan/Ghanaian/South African carriers; Twilio/Africa's Talking voice as fallback. Obtain legal advice on NCC licensing and interconnect requirements for call-centre/telemarketing traffic before production.
- **Dialer:**
  - Preview (agent reviews, then dials).
  - Progressive (auto-dial on agent availability, 1:1).
  - Predictive (pacing ratio from Erlang-based model with live ASR (answer-seizure ratio), AHT and abandon-rate cap).
  - AMD, retries, time-zone and calling-window enforcement, DND/consent suppression checks at dial time.
- **Recording:** dual-channel, encrypted (per-tenant KMS key), stored in-region, retention per programme, legal hold, playback via short-lived signed URLs with watermark/audit.
- **PCI:** integrate a PCI DSS Level 1 DTMF-masking provider (SIP-in-the-middle or API-driven). Payment capture signals auto-pause recording and mark `pci_redacted`, and Kasuwa never receives PAN, only a token and last-four.
- **Quality:** MOS/jitter/packet-loss telemetry per call; agent network test on login; auto-suggest "audio-only low-bandwidth mode".

## 3.9 AI layer (Kasuwa Intelligence on Claude)
- **AI Gateway module:**
  - Central service for all LLM calls, with tenant-level enablement, data-processing region notes, PII redaction (NIN/BVN/PAN patterns), prompt templates (versioned) and model routing.
  - Use a smaller, faster Claude model for classification/summaries at scale and a larger model (e.g., the Opus tier) for complex drafting, agent reasoning and auto-QA rationale.
  - Also handles caching, token metering to AI credits, safety filters and full audit of prompts/outputs (retained per policy).
- **Features:**
  - Summaries: post-call (from transcript), conversation, record ("what's happened on this account").
  - Generative replies: WhatsApp/email drafts in the selected language and tone, grounded on record data and KB. The agent always approves in MVP.
  - Agent assist: streaming transcript (ASR partner) → intent detection → KB retrieval → suggested answer and compliance checklist in the side panel.
  - Scoring: start with rules + gradient-boosted models on tenant data (lead/deal outcomes); Claude provides explanations ("why this score").
  - Auto-QA: the LLM evaluates transcripts against a QA form (rubric in prompt, structured JSON output), with human calibration sampling.
  - AI agents (v2): tool-using agents with a restricted toolset (lookup order, create ticket, send payment link, schedule callback), per-tenant policies, confidence thresholds, handoff to human, and per-resolution metering.
- **RAG:** chunk KB articles, macros and approved documents. Embed and store per tenant (pgvector with RLS; later OpenSearch k-NN). Retrieval is filtered by tenant/programme/locale, and citations are shown to agents.
- **Evaluation:** golden datasets per feature and language (including Pidgin, Hausa, Yoruba, Igbo, Swahili, French), regression-tested in CI on prompt changes.
- **Compliance:** DPA with Anthropic, cross-border transfer assessment under NDPA/GAID (prompts may leave Africa), tenant opt-out, and no training on customer data.

## 3.10 Reporting & analytics architecture
- **Operational reports:** run against Postgres read replicas with the permission-aware query builder (the same RLS). Heavy aggregates are handled by materialised views refreshed incrementally.
- **Interaction analytics:** CDC (Debezium or outbox) → ClickHouse (calls, agent states, messages, SLA events). Wallboards are served from ClickHouse plus Redis live counters, and tenant/programme columns are enforced in every query via a query service.
- **Report builder:** metadata-aware semantic layer (objects, fields, relationships) → SQL generation with FLS applied (restricted fields removed).
- **Exports:** permission-checked, audit-logged, watermarked, optional approval for large exports.
- **Warehouse sync (P1):** per-tenant exports to customer-owned destinations.

## 3.11 Security architecture
- **AuthN:** argon2id passwords, WebAuthn/passkeys, TOTP, SMS OTP fallback (rate-limited), device/session management, SAML/OIDC SSO, SCIM (P1).
- **AuthZ:** a policy engine evaluates (subject roles/permission sets) × (object/field permissions) × (record access: owner, role hierarchy, sharing rules, programme membership, territory). The result is cached per user and invalidated on metadata change. Enforcement happens at the API (guards), the query builder (FLS column stripping) and the database (RLS for tenant/programme).
- **Audit:** append-only `audit_event` (partitioned, hash-chained for tamper evidence), exported to WORM storage for enterprise.
- **Encryption:** KMS envelope encryption; field-level encryption for NIN/BVN/sensitive custom fields with blind indexes for equality search; per-tenant keys for Silo; TLS everywhere, including internal mTLS in the cluster (service mesh optional).
- **Secrets:** cloud secrets manager plus External Secrets Operator; no secrets in repo (enforced by scanners).
- **Compliance tooling:** consent ledger, retention jobs, DSAR workflows, transfer register, DPIA records, breach-response runbook (NDPA requires notifying the NDPC within 72 hours). Verify current GAID timelines with counsel.
- **AppSec:** SAST (Semgrep), dependency (Renovate + OSV), container scanning (Trivy), DAST (ZAP) in staging, annual pen tests, threat models for each module.

## 3.12 Infrastructure & deployment
- **Regions:**
  - Primary pooled cell in **AWS af-south-1 (Cape Town)**, 3 AZs. Alternative: Azure South Africa North.
  - Edge: CloudFront with Lagos PoPs; AWS Lagos Local Zone for WebRTC media relays/TURN to cut West African latency.
  - Local cells: Lagos colocation (Rack Centre / MainOne-Equinix) on Kubernetes (k3s/RKE2 or OpenShift) for residency-sensitive tenants, and Nairobi when Kenyan demand or localisation requires it.
  - Telephony media servers near carriers (Lagos) to minimise latency and international transit.
- **Kubernetes:** EKS with Karpenter; Argo CD GitOps; Helm charts per component; HPA/KEDA autoscaling on queue depth.
- **Managed data:** RDS/Aurora PostgreSQL Multi-AZ with PITR; ElastiCache; OpenSearch Service; S3 with versioning and object lock for recordings under legal hold.
- **CI/CD:** GitHub Actions. Pipeline: lint → typecheck → unit → integration (Testcontainers) → isolation suite → e2e (Playwright) → build images → sign (cosign) → deploy to staging → smoke → progressive rollout (Argo Rollouts canary) → prod. Feature flags (OpenFeature/Unleash) per tenant.
- **Observability:** OpenTelemetry traces/metrics/logs with `tenant_id`, `programme_id`, `cell` attributes; SLO dashboards; PagerDuty/Opsgenie on-call; synthetic checks from Lagos, Nairobi, Accra, Johannesburg.
- **Backups/DR:** continuous PITR (RPO ≤5 min); daily snapshots copied to a second region (e.g., eu-west or an Azure SA region, subject to transfer rules; in-country for local cells); quarterly restore drills; runbooks for region failover (RTO ≤4h).
- **Cost controls:** per-tenant cost attribution; Graviton instances; storage lifecycle (recordings to infrequent-access/Glacier after 30–90 days per policy).

## 3.13 Mobile strategy
- **MVP:** installable PWA (service worker, IndexedDB cache, background sync) for agents/sales on Android, the dominant platform in the market.
- **v1:** Expo React Native app sharing the design tokens and API client.
  - Offline DB (WatermelonDB/SQLite) with a sync protocol: pull changes since cursor, push queued mutations, conflict resolution per field. Sync scope is limited to assigned records and the last 30 days.
  - Push notifications (FCM).
  - Native dialer integration (click-to-call via SIM, logged back as activity) plus VoIP softphone.
  - Camera card scan, geotagged check-ins.
  - Data-saver mode (no images, compressed payloads via persisted GraphQL queries).

## 3.14 Localisation, i18n, multi-currency
- **i18n:** ICU MessageFormat (FormatJS/Lingui); Crowdin (as used by Twenty) or Tolgee for translation workflow; pseudo-localisation in CI; RTL support; locale packs for en-NG, pcm (Pidgin), ha, yo, ig, fr, sw, pt, ar.
- **Formatting:** `Intl` APIs for numbers/dates/currencies (₦1,250,000.00; GH₵; KSh; R; CFA), and configurable first-day-of-week and date format per tenant.
- **Names and addresses:** flexible name model; Nigerian state/LGA reference data; landmark-based address field ("opposite …").
- **Multi-currency:** corporate currency per tenant; record currency; dated FX tables (daily from provider or CBN/central bank sources); conversion in reports at dated or current rate (configurable); rate-lock on quotes; rounding rules per currency (XOF has no minor unit in practice).
- **Holidays/time:** country holiday calendars, programme business hours, IANA timezones (WAT, EAT, SAST, GMT).

