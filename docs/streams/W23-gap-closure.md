# W23 — close every "Not available yet", open item and behaviour gap

The user asked for every control that shows "Not available yet", every open item and every behaviour gap to be built, plus all earlier follow-up ideas. Six streams run in parallel. Each stream owns the items listed under it. If an item needs a file another stream owns, keep that change small and additive and say so in your report.

## Rules for every item
- Build it end to end: API + web + tests that prove the effect (not just that a value saves). Then remove the "Not available yet" label/disabled state.
- If a real external provider is required (Meta, an SSO IdP, a payment gateway, BigQuery, Snowflake, an SMS/WhatsApp provider, an LLM provider), build the full flow behind the provider abstraction the codebase already has (look for existing adapters/ports first), configured from env or workspace settings, with a fake/log driver for tests. A setting with no credentials configured should explain what to configure instead of failing silently.
- Not a financial app: no NIN/BVN/KYC fields anywhere. Kasuwa's own subscription billing (plans/invoices/top-ups for the workspace) is allowed — reuse the existing payments module's provider adapters.
- The dialler and WFM are separate systems: for WFM, only the integration point (port + HTTP adapter configured by env) — do not build a WFM.
- UI matches the existing Relay design pages; design tokens only; components from `packages/ui`; strings through i18n in en, fr and pcm (add keys only, never rewrite others' keys).
- `cn` in packages/ui is plain clsx (no tailwind-merge): never layer conflicting classes.

## W23-A — Workspace, You, Lab, security
1. You: daily summary emails (opt-in per user, scheduled job, uses existing mailer + notification preferences).
2. You → Security: SMS sign-in method (2FA codes sent through the workspace's SMS channel/provider; card becomes a real method).
3. Workspace → Usage and billing: plans and invoices for the workspace subscription, and card payment for credit top-ups (existing payments provider adapters).
4. Lab: Kanban WIP limits (per board column limit, visible over-limit state, configurable in board settings) and Workflow version diff (compare two versions side by side). Make both available.
5. Open items: workspace default language applies to members who never chose a language (needs a "locale chosen" marker); seat limit also blocks direct member adds; Security page shows a clear banner (not error toasts) when a user is sent there by password-expiry or 2FA-required; audit log shows people's names, not IDs.

## W23-B — Data settings
1. Blueprints: limit a stage move to roles; "Create a task on the way".
2. Forecasting: "Last week's call vs closed" accuracy; import quotas from CSV; per-workspace switches for the three fixed forecast options.
3. Data model: count of page layouts that show a field; add a new field to a layout from the create drawer.
4. Translations: "Draft missing with AI" (through the AI gateway, so the monthly limit applies).
5. Kanban stage-share bar and inline stage-gate form (from the follow-up list — Data owns pipelines).

## W23-C — Channels, marketing, sending
1. Facebook/Meta sign-in (OAuth) for connecting Facebook/Instagram/WhatsApp accounts, instead of pasting tokens.
2. Email "Sending settings" tab: workspace default sender, reply-to, open/click tracking — used by every email send path.
3. Uploading call recordings.
4. Schedule adherence: WFM port method for adherence history + HTTP adapter configured from env; the call-centre score uses it when configured.
5. Integrations → Payments: turn matching rules off one by one. Integrations → Marketing: block whole days, custom opt-out words.
6. Open items: sending-domain rule and monthly email limit also cover journeys and workflow emails; embed allowlist also covers web-hosted public pages (booking, survey, portal) via Next middleware; AI monthly limit notifies admins (in-app + email) at 80% and 100%; AI limit enforced atomically (no 30 s overshoot) — e.g. Redis counter or DB row lock.

## W23-D — Portals, booking, AI, compliance, partners
1. Portal SSO sign-in (OIDC; config UI on the portal settings page).
2. Portal "customers can": see and pay invoices, update contact details, book a support callback, chat with an agent.
3. Customer portal assistant (answer bot over the knowledge base, through the AI gateway).
4. Booking pages: WhatsApp confirmation and 1-hour reminder.
5. AI: fallback model when the main one fails; per-workspace provider keys (encrypted with the existing secret box); limit a skill to roles/teams; per-tool approval.
6. Compliance: opt-in requests (double opt-in by email/SMS/WhatsApp); encryption key rotation (re-encrypt in background with progress).
7. Partner portal quote details.
8. Decision 13 (approved): privacy-policy and terms links on public booking, e-sign, survey and unsubscribe pages (small public tenant-settings endpoint).

## W23-E — App-wide behaviour, profile fields, backend decisions
1. "Warn before leaving" also guards in-app navigation (router-level intercept: links, back button) when there are unsaved changes.
2. Creating a record follows "Records open in" (panel / full page / split).
3. Every date/time/number display follows the user's format settings (sweep the ~169 explicit-locale `Intl.*` calls onto the shared format helpers); booking and service admin previews use the user's first day of week.
4. Profile fields used: languages and working hours feed routing (skill/language match, availability); pronunciation shows in the call UI and record header; job title shows on member cards/mentions.
5. Insights: real BigQuery and Snowflake warehouse drivers (REST APIs, configured per workspace).
6. Decisions (approved): forms aimed at leads create only the lead, linking an existing contact with the same email if one exists (no duplicate contacts); the document renderer reuses the stored PDF when the document's content hash is unchanged; search index builds run in the background with a visible status; reserve workspace slugs that clash with top-level routes (`tv`, `api`, `auth`, `portal`, `p`, `book`, etc. — derive from the app's route list).

## W23-F — Follow-up ideas
1. Quote wizard: Template → Products → Send.
2. Per-field offline conflict screen (when an offline edit conflicts with the server, show each field: mine / theirs / pick).
3. Command menu: Recent and Suggested sections.
4. Undo for archive and other deletes (toast with Undo).
5. Every input without a visible focus ring gets one (about 53 `outline-none` inputs).
6. Backend data gaps: public page branding, BPO portal charts, portal payments page data, webchat quick replies — check each, finish what is still missing.

## Migration timestamp ranges
A `20261228…`, B `20261229…`, C `20261230…`, D `20261231…`, E `20270101…`, F `20270102…` — named `<timestamp>_w23<x>_<what>.sql`.
