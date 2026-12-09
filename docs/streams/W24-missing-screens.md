# W24 — give every API feature a screen

An audit on 2026-12-09 compared the 1,322 routes in `apps/api` with every path the web app uses. No web call goes to a route that does not exist. The reverse is not true: about 25 API features have no screen, so users cannot reach them. This brief builds those screens.

The audit was a static scan, so it has false positives (a route built from a variable base looks unused). **Step 0 for every item: confirm there is really no screen** (search `apps/web/src` for the route and for the feature's name, then click through the area). If a screen already exists, drop the item and say so in your report.

## Rules for every item
- The API already exists. Build the screen against it. Only touch `apps/api` for a small additive change (a missing filter, a missing field in a response) and note it in your report. Do not redesign the API.
- Put the screen where users would look for it: settings pages under the existing settings nav, record tools on the record page, list tools on the list page. Do not add a new top-level nav item without a reason in your report.
- Each screen needs loading, empty and error states, and respects the user's permission flags (hide or disable what they cannot do; the API stays the real check).
- Web tests with vitest and msw: one test per screen for the main happy path and one for the permission-denied or error state. Run with `--maxWorkers=2`.
- UI matches the Relay design pages already in the app. Components from `packages/ui`, design tokens only, strings through i18n in en, fr and pcm (add keys only; never rewrite another stream's keys). `cn` is plain clsx: never layer conflicting classes.
- Parallel streams edit `messages/*/settingsNav.json`. On merge conflicts keep both sides' keys.
- Not a financial app: no NIN/BVN/KYC. The dialler and WFM are separate systems; touch them only through the existing ports.
- Machine limits: at most 2 streams at once, `maxWorkers=1` while a dev server is up, stop every server you start.

## Out of scope: routes that are meant to have no screen
Scheduler and maintenance triggers (`*/run-due`, `*/expire-due`, `*/finalize-due`, `sla/sweep`, `rotting/scan`, `partners/maintenance`, `recordings/purge`, `badges/evaluate`), provider callbacks and webhooks (`*/callback`, `messaging/public`, `channels/public`, `forms/public`, `optin.public`, `ussd`, `graphql`, `health`, `apps/fn`), and the public portal sign-in routes that the portal pages already drive.

## W24-A — Access, usage, money and admin
Owner of `features/settings/*` additions for these. Routes in `permissions`, `usage`, `fx`, `dashboards`, `billing`, `security`, `audit`, `notifications`, `payments`.
1. Permission sets: list, create, edit object permissions (`/permission-sets`, `PUT /permission-sets/:id/object-permissions`). Access paths and "private" objects (`/access/paths`, `PUT /access/objects/:id/private`). Place them beside Roles.
2. Usage: grant credits, set rates, override a limit (`POST /usage/grants`, `PUT /usage/rates`, `POST /usage/limits/:id/override`) on the Usage and billing page, admin only, each with a reason field and an audit entry visible in the audit log.
3. Currency: exchange-rate settings and a "sync now" button (`/fx/settings`, `/fx/sync`), with the date of the last sync.
4. Report schedules: list, create and "send now" for scheduled dashboard emails (`/report-schedules`, `/report-schedules/:id/send`), reachable from the dashboard's menu.
5. Security: unlock a locked user (`POST /security/login-attempts/unlock`), change an API key's role (`PATCH /api-keys/:id/role`), programme members list (`/programmes/:id/members`).
6. Billing documents: purchase order status change, invoice ageing report, cancel a payment link (`/purchase-orders/:id/status`, `/invoices/ageing`, `/payment-links/:id/cancel`).
7. Audit: "Export CSV" button (`/audit/events/export.csv`) respecting the current filters.
8. Notifications: the bell badge uses `/notifications/unread-count` instead of fetching the list.

## W24-B — Service desk, knowledge and messaging
Routes in `service`, `knowledge`, `messaging`, `inbox`, `routing`, `business-hours`, `calendar`.
1. Service settings page (`GET/PATCH /service/settings`).
2. Ticket routing rules and escalation rules: list, create, order, enable/disable (`/ticket-routing-rules`, `/escalation-rules`), with a plain-language summary of each rule.
3. Entitlements: list per account, add, and a "consume" action on the ticket (`/entitlements`, `/entitlements/:id/consume`), shown on the account and ticket pages.
4. Ticket actions: split a ticket, assign, send a survey (`/tickets/:id/split`, `/assign`, `/survey/:surveyId/send`) in the ticket workspace.
5. Shared inboxes: create and read (`/shared-inboxes`, `/shared-inboxes/:id/messages`). Email drafts and snippets: a drafts list, a snippet picker in the email composer (`/email-drafts`, `/email-snippets`). Message tracking (opens/clicks) on a sent email (`/messages/:id/tracking`).
6. Inbox: "Create contact from this conversation" and "Link to contact" (`/inbox/conversations/:id/create-contact`, `/contact`). Agent "Pull next" and own routing status (`/routing/pull`, `/routing/me`).
7. Knowledge: internal search box and "Ask" answer panel for agents (`/knowledge/search`, `/knowledge/answer`).
8. Business hours: preview a calendar's next 14 days (`/business-hours/calendars/:id/preview`). Calendar: cancel an event, sync a channel now, list bookings for a booking page (`/calendar/events/:id/cancel`, `/calendar/channels/:id/sync`, `/booking-pages/:id/bookings`).

## W24-C — Marketing, consent, leads and sales
Routes in `marketing`, `segments`, `sequences`, `consent`, `campaigns`, `leads`, `sales`, `forecasting`, `partners`, `community`.
1. Segments: reach estimate, change history and status on the segment page (`/segments/:id/reach`, `/history`, `/segments/status`).
2. Sequences: enrolments list with "stop", and a stats tab (`/sequences/:id/enrolments`, `/stats`, `POST /sequences/enrolments/:id/stop`).
3. Marketing: broadcast stats and cancel; event registrations, stats, close-out and cancel a registration; exit a person from a journey; recompute a person's score; attribution influence report and a person's touches; start an A/B test and pick a winner; tracked-link builder (`/marketing/...` routes listed in the audit). Topic unsubscribes list (`/campaigns/topic-unsubscribes`).
4. Consent: contact points grant/withdraw, lead grant/withdraw/processing, person processing basis (`/consent/contact-points*`, `/consent/leads/:id/*`, `/consent/people/:id/processing`) on the contact and lead record pages and in Settings → Compliance.
5. Leads: assign a lead, lead capture settings with secret rotation (`/leads/:id/assign`, `/leads/capture-config`, `/rotate-secret`).
6. Sales: deal splits (`/sales/opportunities/:id/splits`), household members, bulk tag apply, forecast period lock and "remind owners" (`/forecast/periods/:id/lock`, `/remind`), partner lead distribution and MDF claim.
7. Community (portal): vote, flag and mark best answer in the customer portal's community pages (`/portal/community/...`), plus moderation of flags in the admin community page.

## W24-D — Data model, documents, insights and providers
Routes in `metadata-advanced`, `formula`, `documents`, `esign`, `insights`, `dedup`, `import-export`, `gamification`, `workflows`, `checkins`, `timeline`, `portal/bpo`.
1. Field options: add, reorder and "where is this used" for select options; auto-number fields; picklist values per record type; localized object names (`/metadata/fields/:id/options*`, `/metadata/objects/:id/auto-number-fields`, `/record-types/:id/picklists`, `/metadata/localized-objects`). Formula fields: "Recompute" with progress. Nigerian locations picker data (`/reference/ng-locations`) for address fields.
2. Duplicate check while creating a record: warn with a link to the likely match (`POST /records/:object/duplicates/check`), in the create panel and quick-create.
3. Documents: template field list and validate, live preview, library folders and linking an item to a record (`/documents/templates/:id/fields`, `/validate`, `/documents/preview`, `/documents/library/folders`, `/items/:id/links`).
4. E-sign: send, remind and void an envelope; audit trail, tracking and downloads (`/esign/envelopes/:id/send|remind|void|audit|tracking|downloads`) on the envelope row in the documents widget. Check the public signing page also covers OTP, decline and tracking (`/public/sign/:token/otp|decline|track`).
5. Insights: warehouse sync jobs: list, create, run now, run history, pause (`/warehouse-syncs*`); data-quality transfers (`/data-quality/transfer(s)`); AI translate helper where the API offers it. Reached from Settings → Integrations next to the BigQuery/Snowflake connections.
6. Imports/exports: export progress bar and file download (`/exports/:id/progress`, `/exports/:id/:fileId/file`).
7. Gamification: set targets, start a contest, standings and leaderboard on the existing gamification pages (`/gamification/targets`, `/contests/:id/start`, `/contests/:id/standings`). Map: field check-in points on a map page (`/map/points`). Timeline filters use `/timeline/types`. Workflow approvals: submit a record for approval and see its approval state and workflow runs on the record (`/records/:object/:id/submit-approval|approval|workflow-runs`).
8. BPO portal: bind real providers for the sections that still answer "not available" (the per-programme `/portal/bpo/programmes/:id/*` routes: dashboard, reports, tickets, usage, scripts, recordings, QA; memory says 5 of 9 sections lack a provider, so check which). First list which ports have no provider, and wire the ones Kasuwa's own data can answer; report the rest as open questions.

## Acceptance (every stream)
- Each item: screen reachable from the nav or the page named above, works against the real API on the dev server, and has tests.
- No "Not available yet" label added; no hard-coded demo data.
- `npm run typecheck`, `npm run lint` and `npm test` pass for the workspaces touched.
- Report lists: items built (feature → files), items dropped because a screen already existed, API changes made, open questions, and test summary lines.
