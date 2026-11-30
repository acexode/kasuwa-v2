# Wave 6: close the gaps left by waves 4 and 5

Waves 4 and 5 are merged on `dev`. Their agents reported these gaps. Each stream below closes one group of them.

**The dialler is parked.** Its code on this machine is stale. Do not read or change `../Dialler`, and do not add dialler integration work.

## Shared rules (all of CLAUDE.md still applies)
- **Licence:** read Twenty (`../twenty`) only for behaviour, write your own code, and never open a file whose first line contains `@license Enterprise`. Check with `head -1` first.
- **Web:** use `@kasuwa/ui` components and design tokens only. Every string goes through i18n in `en`, `fr` and `pcm` (natural Nigerian Pidgin). Every UI change gets component tests. The budget is 300 KB per page.
- **API:** changes are additive, in the module that owns the area, with integration tests and isolation cases.
- **Migrations:** name them `20261202HHMMSS_w6<x>_<what>.sql`. Each stream uses only its own HHMMSS block: W6-A 01xxxx, W6-B 02xxxx, W6-C 03xxxx, W6-D 04xxxx, W6-E 05xxxx. Because of FORCE RLS, data backfills must loop over tenants with `set_config('app.tenant_id', t.id::text, true)`.
- **Hosts:** use `127.0.0.1`, not `localhost`, for Postgres (:5440) and Redis (:6390).
- **Before you report:** `npm run typecheck`, `npm run lint` and `npm test` must pass for every workspace you touched.
- **Query-cache rule:** one TanStack Query key means one data shape. To reshape cached data, use `select`; never return a different shape from `queryFn` under a key that another hook already uses. A clash of this kind crashed the sidebar on the blueprint settings page.

---

## W6-A: Record navigation, Kanban create card, bundle size
**Owns:**
- `apps/web/src/features/record-page/**`
- `features/views/{kanban-view,table-view}.tsx`
- `features/fields/**`
- lazy-loading changes in any route file that is over budget

1. **Next and previous record:** on the record show page and in the side-panel preview, add up and down arrows plus keyboard shortcuts that step through the records of the view you came from, in its current sort and filter order. Show the position, for example "3 of 120". This matches Twenty's record show page.
2. **Kanban "+ New" card:** replace the plain input row in a Kanban column with a real card that has a focused title field.
   - Enter saves the record with that column's group value and opens it in the side panel.
   - Esc cancels.
3. **Bundle size:**
   - Bring `objects/[object]/[id]` (357 KB) and the marketing, campaigns and dashboards routes (up to 360 KB) under 300 KB. Lazy-load the action dialogs in `record-header-actions.tsx`, the editors and the charts.
   - Run `npm run build -w @kasuwa/web` and paste the route sizes into your report.

## W6-B: Command menu: settings registry and workflow run
**Owns:**
- `apps/web/src/shell/{command-menu.tsx,command-menu-state.ts,registry/**}`
- `features/actions/**`
- `navigation/use-command-sync.ts`
- additive API changes in `apps/api/src/modules/workflows`

1. **Settings commands:** build them from the W5-C settings registry, not from a static list, so every registered settings page appears in the menu automatically, with permission gating applied.
2. **`navigation/use-command-sync.ts`:**
   - It currently opens `record.create` incorrectly. Fix that.
   - It posts to a `/workflows/:id/run` route that does not exist. Either point it at the existing manual-trigger endpoint, or add `POST /workflows/:id/run` to the workflows module, with tests.
   - Make "Run workflow" work end to end, both from the command menu and from the selection action bar, including the selected record ids.
3. **Hung `@kasuwa/shared` test run:** `npm test -w @kasuwa/shared` hung with no output during the last full run. Find out why (an open handle, the watch mode default, a stuck worker) and fix it, so the suite exits on its own.

## W6-C: Email change and member endpoints
**Owns:**
- `apps/api/src/modules/security/**` and the auth/user parts of the API needed for email change
- `apps/web/src/features/settings/profile/**`
- the `/members` routes

1. **Verified email change:**
   - The profile page lets a user request a new email address.
   - The API sends a verification link to the new address through the existing mailer, and a notice to the old address.
   - The change applies only after the link is confirmed.
   - The token is single-use and expires after 24 hours, and it is rate-limited.
   - Sessions and other auth state stay consistent after the change.
   - Write integration tests, including the isolation cases.
2. **`GET /members` shadowing:** the security admin list shadows the member directory. Today W5-A works around it with `/members/directory`.
   - Give every route a clear, distinct path.
   - Keep `/members/directory` working.
   - Update every web caller.
   - Explain the final route map in your report.

## W6-D: Unfinished settings pages
**Owns:**
- `apps/web/src/features/settings/{ai,data-model,admin,communication,apps}/**`, `features/data-model/**` and their routes
- additive API changes in the owning modules

Finish these four pages to Twenty's behaviour. Check `head -1` for the Enterprise header before you open any Twenty file.
1. **AI:** prompts (tenant-level system and agent prompts, editable, with versioning if cheap) and tools (list the tools available to agents, with per-tool enable and disable).
2. **Data model index management:** list an object's indexes, and create or delete custom indexes on its fields (unique or not), validated server-side. Use a safe concurrent build where Postgres allows it, and add tests.
3. **App monitoring (admin panel):** health and queue status for installed applications and workers: last run, error counts and recent failures.
4. **Communication channels page:** one page that lists every configured channel (email sending domains, WhatsApp, SMS, webchat, USSD), with status and links to each channel's own settings. Register every page in the settings registry.

## W6-E: Wire the wave 4 cross-stream ports
**Owns:**
- the `*.module.ts` and port provider/consumer files across `apps/api/src/modules/**`, only where they are needed for wiring
- new tests under `apps/api/test/w6e/**`

Wave 4 defined these ports, each with a safe fallback (see the table in `docs/streams/W4-crm-modules.md`):
- CONSENT_PORT
- CHANNEL_SEND_PORT
- LEAD_PORT
- BUSINESS_HOURS_PORT
- SERVICE_PORTAL_PORT
- PRICING_PORT
- DOCUMENT_PORT
- TELEPHONY_PORT
- SCORING_PORT
- TERRITORY_PORT
- ANSWER_BOT_PORT
- BPO_PORTAL_PORT
- any other `*_PORT`

Some consumers still use the fallback even though the real provider exists.

**Steps:**
1. Grep for every `*_PORT` token and inventory it: provider, consumers, and whether each consumer is wired to the real provider or still on the fallback. Put that table at the top of your report.
2. Wire every consumer to the real provider. Use `@Optional() @Inject(X_PORT)` or global modules so that module import cycles cannot form, and keep each fallback for when a provider is disabled.
3. Write one integration test per port that proves the real provider is called. Examples:
   - a marketing send skips a contact without consent;
   - a form submission creates a lead through dedup;
   - an SLA uses business hours;
   - a quote renders through DOCUMENT_PORT.
4. **TELEPHONY_PORT:** wire it only to Kasuwa's own telephony module. No Dialler changes.
5. Do not change port interfaces, except additively.
