# Wave 3: integration and parity gaps

Waves 1–2 are merged on `dev` (1,160 tests green). Each stream built against interfaces for things owned by other streams. This wave **connects those seams** and closes the parity gaps the streams reported.

Ownership is by file. Stay inside your list. If you need something from another W3 agent's files, write it under "Open questions" in your report.

---

## W3-A1: Core and shared contracts

**Owns:**
- `packages/shared/**`
- `apps/api/src/core/**`
- `apps/api/src/worker.ts`
- `apps/api/src/main.ts`
- `apps/api/test/helpers/**`
- `apps/api/test/isolation/isolation.test.ts`
- a new `apps/api/test/smoke/**`

1. **Permission flags**: add `UPLOAD_FILE` and `DOWNLOAD_FILE` to `PermissionFlag`. Add them to the member defaults too, so Member gets both.
2. **Actor type**: add `'app'` to ActorType. `PermissionService` must treat `app` like `api_key`: never bypass, use the app's role.
3. **Settings schemas**: in `field-config.ts`, `FormulaSettings` gains `rollup` (typed to match `modules/formula`) and `TextSettings` gains `autoNumber`. Add field types `DURATION` (seconds, displayed h:m) and `GEOLOCATION` (`{lat,lng,accuracy?}`), including zod schemas and records-layer read/write/filter support.
4. **`withTenantTx`**:
   - Also set `app.member_id` and `app.role_ids` (comma list) from the context.
   - API-key actors must get `app.role_ids` from their role so S1's row rules apply to them.
   - Make sure the S1 helpers (`kasuwa_ctx_member_id`, `kasuwa_ctx_role_ids` in S1's migration) read these settings first, and only derive from the DB as a fallback. If they need changing, add a NEW migration `20261129000100_w3_rls_ctx.sql`.
5. **Records service**:
   - **FORMULA fields** appear on read: stored values come from `custom`/`data`; query-time values are compiled inline using the shared expression compiler (see `modules/formula` for how S3 does it, and reuse its exported service via an injection token if cleaner). They must also be filterable and sortable.
   - **`skipCount`** list option.
   - The aggregate endpoint supports the extended ops S2 implemented: `countUnique`, `countEmpty`, `countNotEmpty`, `percentEmpty`, `percentNotEmpty`, `countTrue`, `countFalse`.
   - **Write hooks can modify values**: run `prepare()` after the hooks, or pass a mutable patch, so auto-number can move from an event to a hook. Keep S3's subscriber working.
   - **Timeline at write time**: honour field-level `audit_disabled` (S4 column) and never store diffs of fields marked sensitive.
6. **Worker start registry**: add `WorkerRegistry.register({ name, start(), stop() })` in core, called by `worker.ts` and by `WORKER_INLINE`. Do not edit feature modules; A2 moves them onto it.
7. **Auth hooks**:
   - Add a post-signup and post-login hook list in `AuthService` (`registerPostAuthHook`), so S1's `ApprovedDomainsService.autoJoin` can plug in (A2 wires it).
   - Sessions created by core must set `scope_tenant_id` when a tenant is chosen.
   - Update `session.last_active_at` at most once per minute on authenticated requests (cheap, throttled in Redis).
8. **Smoke test** `test/smoke/app-boot.test.ts`: boot the FULL app with every `FEATURE_MODULES` entry and `WORKER_INLINE=true`, sign up, then hit one GET per module. This catches DI and module-ordering failures.

## W3-A2: Cross-module backend wiring

**Owns:** everything under `apps/api/src/modules/**`. Edit only wiring, adapter and registration code, not feature logic, except where noted.

1. **Workers**: once A1 lands `WorkerRegistry` (merge `dev` when told), move S2 `JobsService`, S4 `S4Workers`, S6 `S6Workers`, S5 runtime and S8 scheduler onto it, and remove the argv sniffing. Until then, prepare the change. Also schedule:
   - S7 `AgentService.tickAll()` (every minute)
   - `AuditService.cleanup()`, `UsageService.rolloverExpired()` and `AiGateway.purgeCallLogs()` (daily)
2. **Port bindings** (bind the real implementations):
   - S5: `S5_MAILER_PORT` → S6 `MAILER`; `S5_NOTIFICATION_PORT` → S4 `NotificationService`; `S5_AI_PORT` → S7 `AiAssistService` (`ai.agent` and `ai.classify`).
   - S4: `EMAIL_CHANNEL` → S6 `TransactionalMail`/`MAILER`.
   - S2: `MAILER` → S6.
   - S6: `FILE_RESOLVER` → S4 files.
   - S8: `APPS_BILLING_PORT` → S7 `UsageService`. S8 AI and messaging ports → S7 gateway and S6 ingest where possible.
   - S7: `WORKFLOW_PORT` → S5 run engine; `VIEWS_PORT` → S2 views.
3. **Registries**:
   - S6 "email received" trigger (`email.received`) and "send email" / "draft email" actions go into S5's registries, along with the `calendar.booked` trigger.
   - S5 timeline rows move to S4's `registerTimelineActivityType`.
   - S8 manifest collections (views, layouts, navigation, commands) go to `APPS_COLLECTION_HANDLERS` handlers backed by S2 and S4 services.
4. **Sandbox**:
   - Unify S8's `FunctionRuntime` onto S5's `IsolatedVmSandbox`, keeping both interfaces as thin adapters.
   - S8 `AppSecrets` → core `EncryptionService`.
5. **Blueprint**: S5 gating `condition` moves from the Filter DSL to S3's expression language, accepting both for backward compatibility.
6. **Auth**: S1 `ApprovedDomainsService.autoJoin` goes onto A1's post-auth hook. S1 emits `auth.login`, `auth.logout`, `auth.login_failed` and `impersonation.*` outbox events for S7's audit.
7. **Audit events**: S2 export, S4 file download and S3 workspace export emit `export.created` and `file.downloaded` outbox events.
8. **Notes, tasks and attachments** written by S4 must go through `RecordsService` (or call `PermissionService.assertObject` explicitly) so object permissions apply.
9. **Scheduled reports** (S2) run as the schedule owner's context, not as system.
10. **Tests**: add an integration test per binding (e.g. a workflow send_email step results in a message in the S6 log mailer).

## W3-B1: Web shell, auth and settings UIs

**Owns:**
- `apps/web/src/shell/**`, `apps/web/src/lib/**`, `apps/web/src/app/(auth)/**`
- new auth routes (`/join/[token]`, `/invite/[token]`)
- `apps/web/src/features/settings/**` (S1's area)
- `apps/web/src/features/settings-accounts/**`, `settings/{ai,usage,audit,apps}`
- `apps/web/messages/{fr,pcm}/**` for shell and settings namespaces

1. **Shell**:
   - `app-shell.tsx` calls `useS4Shell(member)`; `topbar.tsx` renders `<NotificationBell/>`.
   - Replace `lib/contracts.ts` TEMP types with `@kasuwa/shared` imports where they exist. Add `transpilePackages: ['@kasuwa/shared']` to the Next config.
   - Fix the `/auth/me` memberships type (the real API nests `tenant`).
2. **Sign-in**:
   - Handle the 202 `{challenge}` response by rendering S1's `SecondFactorStep`.
   - Add `PasskeyButton` and `SsoDiscovery`.
   - Build the `/join/[token]` and `/invite/[token]` pages.
3. **Impersonation UI**: start impersonation from Members, swap the tokens, show a banner with a stop button.
4. **Roles**: field-permission editor (per role × object × field, read/update), and a nested AND/OR/NOT row-rule builder (deeper than one level).
5. **View sharing picker**: roles, teams and programmes. The API exists in S2; add the UI as a dialog component exported from `features/settings/sharing-picker` that S2's view switcher can open. B2 mounts it.
6. **French and Pidgin catalogs**: write `fr` and `pcm` catalogs for every namespace you own. Pidgin must be natural Nigerian Pidgin, not English with substitutions.
7. **Tests**: component tests for each new UI.

## W3-B2: Record page, widgets, data model, views polish

**Owns:**
- `apps/web/src/features/{record-page,layouts,activities,navigation,notifications,views,dashboards,import,data-model,workflows,email,calendar,campaigns,ai,marketplace,front-components}/**`
- `packages/ui/**` (additive only)
- `apps/web/messages/{fr,pcm}/**` for those namespaces

1. **Widget registry** (S4 `registerWidget`): register `EMAILS` → S6 `EmailWidget`, `CALENDAR` → S6 `CalendarWidget`, `WORKFLOW_RUNS` → S5 runs for the record, `RELATED_TABLE` → an S2 table bound to a relation, `CHART` → an S2 chart widget, and CUSTOM → S8 `FrontComponentHost`.
2. **Record page**:
   - Mount S5's `BlueprintTransitionBar` (for objects with a blueprint) and S7's `AiRecordActions` in the header.
   - Relation fields are editable inline, with a record picker.
3. **Data-model UI**:
   - field edit/delete
   - select-option editor (add, rename, recolour, reorder, delete with remap)
   - rollup config
   - many-to-many creation
   - duplicate criteria tab
   - translations for fields and options (not just object labels)
4. **Views polish**:
   - **`packages/ui` DataGrid**: add a footer row slot so aggregates align under their columns (additive), and use it in S2's table.
   - **Kanban**: within-column ordering via record `position`, and aggregates computed server-side using the aggregate endpoint.
   - **Chart data**: call the native aggregate endpoint (A1 adds the extended ops; until merged keep the fallback).
   - **Sharing**: mount B1's sharing picker in the view switcher. If B1 is not merged yet, build against its exported component name `ViewSharingDialog` and stub it locally.
5. **Layout editor**: per-role, per-programme and per-record-type assignment UI.
6. **Campaigns**: the campaign editor uses the S4 tiptap editor; the audience can be a saved view.
7. **French and Pidgin catalogs**: write `fr` and `pcm` catalogs for every namespace you own.
8. **Tests**: component tests for each new UI.
