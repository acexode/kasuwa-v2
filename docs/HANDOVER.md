# Kasuwa CRM: handover (2026-12-10)

You are taking over Kasuwa CRM from another Claude session. This page tells you what exists, how the work is run, what was just finished and what comes next. Read it after `CLAUDE.md` and before starting anything.

## 1. The project in one paragraph
Kasuwa is a CRM for Nigerian and West African businesses: sales, service desk, contact centre, marketing, partner and customer portals, and admin. The repo is `C:\dev\ideas\Kasuwa-CRM` (GitHub `acexode/kasuwa-v2`). It is a npm-workspaces monorepo:
- `apps/api`: NestJS, Drizzle, Postgres 16 with row-level security, Redis and BullMQ.
- `apps/web`: Next.js App Router.
- `packages/ui`, `packages/shared`, `packages/sdk`.

Product scope is in `kasuwa-feature-spec.md`. Architecture is in `docs/ARCHITECTURE.md`. Every past build stream has a brief in `docs/streams/`.

The feature reference is a clone of Twenty CRM at `C:\dev\ideas\twenty`. The licence rules for using it are in `CLAUDE.md` section 1 and are non-negotiable:
- read the AGPL source, never copy it;
- never open files headed `@license Enterprise`;
- never use the name "Twenty" in product code.

## 2. Who you work for and how
The user is the product owner. They direct the work in short messages ("make the PR then merge to main", "Yes, push dev"). The established way of working:

- **You orchestrate; Sonnet subagents build.** Big work is split into streams (W1 to W24 so far). Each stream gets a brief in `docs/streams/` and runs as a background agent in its own git worktree (`.claude/worktrees/agent-<id>`) on its own branch. Agents report back. You review the code, screenshots and test results, send them back for fixes, approve, then merge into the local `dev` branch.
- **The user's rules for agent work** (stated during W24):
  - Agents must report back to you, and you review and approve their work before anything is merged.
  - Once a stream is approved and merged, remove its worktree, branch and any unused files.
  - For new screens, agents first build the UI on sample data and send screenshots. Integration with the API starts only after the user has seen the screenshots and said go.
- **Push and merge only when the user asks.**
  - `dev` is the working branch; `main` is the release branch.
  - The user asks for a PR from `dev` to `main` and then for it to be merged. The last one was [acexode/kasuwa-v2#3](https://github.com/acexode/kasuwa-v2/pull/3).
- **Design is strict.**
  - The UI follows the "Relay" look: obsidian nav rail, porcelain canvas, a single jade accent, white cards with hairline rings, and Inter / Noto Sans Mono.
  - Screens must match the Claude Design exports, unpacked under `C:\dev\ideas\kasuwa-design-src`, exactly. That includes their own icon set (exported from `@kasuwa/ui`), never lucide.
  - Agents must not invent styles, colours or icons. New screens are assembled from existing components: `packages/ui`, `features/settings/chrome.tsx`, `relay-ui.tsx`, `detail-ui.tsx`.
  - Two earlier visual directions were rejected: a cream "newspaper" look, and a loud emerald sidebar with rainbow tiles.
- **Scope facts.**
  - Kasuwa is not a financial app: no NIN, BVN or KYC.
  - The dialler (`C:\dev\ideas\Dialler`) and workforce management are built elsewhere and parked. Do not rebuild or integrate them unless the user brings them back.

## 3. Machine and environment (important; this machine crashes easily)
- **Memory.** The machine is Windows with 15.5 GB RAM, and earlier sessions crashed from memory exhaustion.
  - Run at most 2 build agents at a time.
  - Agents run vitest in run mode with `--maxWorkers=1` or `2`, never the API and web suites together.
  - Start dev servers only when needed. Kill every process tree you start (`taskkill /T /F`, or TaskStop for your own background tasks).
  - Set `NODE_OPTIONS=--max-old-space-size=3072` on long-lived Node servers.
- **Upper-case drive letter.** Always run npm and tests from an upper-case `C:\` path (PowerShell `Set-Location C:\...`). A lower-case `c:\` makes React and vitest load twice, which shows up as "Invalid hook call" or "Invalid Chai property".
- **Infrastructure.**
  - Postgres 16 is on `127.0.0.1:5440` and Redis on `127.0.0.1:6390`. Use `127.0.0.1`, not `localhost`.
  - Never run `docker compose up/down/restart`; other projects share Docker.
  - The containers have restart=no, so after a reboot run `docker start kasuwa-postgres-1 kasuwa-redis-1`.
  - Redis has a 256 MB limit. Watch `INFO memory` if API tests start timing out. Raising it to about 512 MB is still an open suggestion.
- **Database URLs** (from `.env.example`):
  - `DATABASE_OWNER_URL=postgres://kasuwa_owner:kasuwa_owner_dev@127.0.0.1:5440/kasuwa_dev`
  - `DATABASE_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:5440/postgres`
  - Each stream uses its own database: `npm run db:create -w @kasuwa/api -- kasuwa_<stream>`.
  - `kasuwa_dev` is the shared demo database. Do not let agents write to it.
  - To seed a fresh database: sign up `demo@kasuwa.local` / tenant `demo-workspace` through `POST /auth/signup`, then run `scripts/seed-demo.mjs` against that API.
- **Ports.**
  - Main: API 4100 (health at `/api/v1/health`), web 3100.
  - Per stream: API 41xx and web 31xx (W24 used 4151–4154 and 3151–3154).
- **Running the API.** `npm run dev -w @kasuwa/api` (node --watch) restart-loops on this machine. Run `node -r @swc-node/register src/main.ts` from `apps/api` instead.
- **Fresh worktrees** need `npm install`, then `npm run build -w @kasuwa/shared` and `npm run build -w @kasuwa/sdk` before the tests run.
- **API tests** run from `apps/api` (`npx vitest run <file>`). From the repo root they collect nothing. `test/events.test.ts` "BullMQ pipeline" times out on this machine whatever the code; treat it as environmental.
- **Screenshots.** `node scripts/screenshot.mjs --app demo-workspace/<path> --base http://127.0.0.1:31xx --width 1440 --height 900 --full --out x.png` drives headless Chrome signed in as the demo user. `--design`, `--eval` and `--inject` options also exist. Write app paths without a leading slash.
- **Code gotchas.**
  - `cn` in `packages/ui` is plain clsx with no tailwind-merge, so never layer conflicting classes.
  - Python's `open(p,'w')` on Windows writes CRLF; pass `newline=''`.
  - After merging new `@kasuwa/ui` exports, restart `next dev` and delete `apps/web/.next`.
  - Parallel streams that both edit `messages/*/settingsNav.json` conflict on merge: keep both sides' keys.
  - The settings-icons test requires every settings page to have a unique icon.
- **Commits.** End commit messages with the attribution line in force for your account. This session used `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. End PR bodies with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## 4. State of the code right now
- **Branches.** `dev` and `main` are both pushed and identical in content. `main` has merge commit `258d703` (PR #3) on top of `dev` at `fdc100f`. The working tree is clean.
- **No stray state.** No worktrees, extra branches, stream databases or background servers are left.
- **Built so far.** Waves 1–23 built Twenty parity, the CRM modules Twenty lacks, UX parity, the Relay redesign, the call centre, marketing, settings, and gap closure. The briefs are in `docs/streams/`.

### W24, just finished: every API feature gets a screen
Brief: `docs/streams/W24-missing-screens.md`. The four streams built their screens on sample data first. The user saw screenshots and approved them, then the screens were wired to the real API.

| Stream | What it added |
|---|---|
| A: access, usage, admin | Permission sets; record access (curated object list); currency with last sync; usage admin (grants, limit overrides and rates now require a `reason`, and each writes an audit entry); locked sign-ins; programme members; API-key role; report schedules; invoice ageing; payment links on invoices; audit CSV export; unread-count badge; purchase-order status. Migration `20270110010000_w24a_fx_last_synced.sql`. |
| B: service and messaging | Service desk settings; ticket routing and escalation rules; shared inboxes; entitlements (ticket and company); ticket assign, split and survey; inbox Pull next and create/link contact; knowledge search and ask; business-hours 14-day preview; bookings list; calendar cancel and sync; email drafts, snippets and open/click tracking. |
| C: marketing, consent, leads, sales | Segment history; sequence enrolments, stats and stop; topic opt-outs; broadcast live card and cancel; event close-out; journey exit; contact scoring and tracked links; consent management; lead assign; lead capture settings (secret rotation); deal splits; household members; bulk tags; forecast lock and remind; partner lead distribution; MDF claims with proof upload. |
| D: platform | Option "where used"; auto-number fields; record-type picklists; localized object names; formula recompute; Nigerian state/LGA pickers; duplicate warnings on create; document preview, fields and library; e-sign manage (signers, audit, send/remind/void); data warehouse syncs and owner transfers; gamification targets and contests; field check-in map (`/map`); timeline event-type filter; record approval card with workflow runs. |

**API changes in W24 (all additive):**
- New GET routes: `/usage/rates`, `/access/objects`, `/security/login-attempts?locked=true`, `/payment-links?invoiceId=`, `/shared-inboxes`, `/service/assignees`.
- New POST route: `/portal/partner/mdf-files`.
- Extra fields on `/permission-sets`, `/fx/settings`, `/invoices/ageing` and `/routing/me`.
- One tightening: usage grants, overrides and rate changes now reject a request without `reason`.

**Checks after merging:**
- Web and API typecheck clean.
- The touched web folders pass (447 tests).
- The new API tests pass (32).
- The full web and API suites were **not** rerun on the merged code, and there is no CI. Running them is a sensible first step: web from `apps/web`, then API from `apps/api`, one at a time. The last full run, before W24, was web 1439/1439 and API 3363/3363.

## 5. Is every UI integrated with the API?
Nearly, but not entirely.
- **BPO portal providers: done.** `BpoPortalAdapter` (`apps/api/src/modules/wiring/port-adapters.ts`, bound in `port-bindings.ts`) answers every `/portal/bpo/programmes/:id/*` section from Kasuwa's own data: dashboard, reports, tickets, usage, scripts, recordings, QA. `test/w7a/bpo-sections.int.test.ts` passes (20/20, rechecked 2026-12-10). Earlier notes saying 5 of 9 sections lack a provider, and item 8 of the W24 brief, are stale. The "not available yet" banner only shows when the port is unbound. Not checked: the screens in the browser.
- **Ports with no provider.** `WFM_PORT` (parked). `WEB_SEARCH_PORT` is bound from env in `ai.module.ts`.
- **Older "not yet" controls**, which predate W24:
  - compliance opt-in requests and key rotation;
  - one Layouts setting;
  - switching off the three always-on data features per workspace;
  - logging a call by hand on the record page.

  The AI translation helper named in the W24 brief was not built or reported either.
- **Checked only by tests, not in the running app:**
  - the side-panel duplicate warning;
  - e-sign send, remind and void;
  - library folder create and unlink;
  - starting a contest;
  - calendar Sync now (needs a real Google or Microsoft account);
  - forecast lock-time save.
- **No screen by design:** scheduler and maintenance triggers, provider callbacks and webhooks, health, GraphQL, and the public portal sign-in routes.
- **Caveat.** "Every API feature has a screen" came from an automated route-matching audit that had false positives. Treat it as a strong estimate, not a proof.

## 6. Open follow-ups (none started)
1. (BPO portal providers: already done, see section 5.)
2. ~~Shared email snippets had no permission flag~~ Done 2026-12-11: `shared: true` on snippets and templates needs the `WORKSPACE` flag (403 otherwise).
3. ~~Formula recompute returned 500 on a type error~~ Done 2026-12-11: it answers 422.
4. ~~MDF proof upload had no limits~~ Done 2026-12-11: photos, PDF, CSV and office files only (extension must match), 10 MB cap, 30 uploads per user per hour. The customer upload route (`POST /portal/files`) still takes any type the file service allows and has no per-user limit.
5. ~~Broadcast results showed a raw `blocked_no_channel` key~~ Done 2026-12-11: six `blocked_*` reasons translated in en, fr and pcm. The fr and pcm wording has not been reviewed by a native speaker.
6. ~~Deleted workspaces were never cleaned up~~ Done 2026-12-11: deleting sets a grace period (`WORKSPACE_PURGE_GRACE_DAYS`, default 30). Members are emailed at once, the owner a week before the end. The owner can restore it from the "no longer available" page (`POST /tenants/:slug/restore`). The `workspace-lifecycle` schedule (every 5 minutes, in `modules/wiring/workspace-lifecycle.service.ts`) then removes the workspace, its stored files and frees the address. Needs the worker: it does not run in a dev API unless `WORKER_INLINE=true`. Not done: legal holds and external side effects (webhooks, connected apps) are not checked before a purge; pt emails are untranslated-reviewed; the "30 days" in the delete dialog is fixed text.
6. Inbound mail to a shared inbox auto-creates a contact for the inbox's own address.
7. Person consent grant and withdraw have no explicit object-permission check.
8. Formula recompute stores no last-run time, and the progress bar is an estimate because the route is synchronous.
9. The field map only covers check-ins and accounts, and accounts need coordinates in their address (no geocoding).
10. Deal splits cannot be cleared back to none, because PUT needs at least one split.
11. The MDF claim proof field is the plain browser file input, the same as the existing portal ticket attachment field.
12. The workflow `record.updated` trigger did not create a run in W24-D's test setup.
13. Earlier open items:
    - raise the Redis limit;
    - paid-plan renewal reminders or auto-renewal;
    - should lead-aimed forms also create a contact?
    - the document renderer saves a new PDF on every view;
    - index builds run synchronously;
    - the workspace slug "tv" is not reserved.
14. Design follow-up candidates waiting on the user:
    - a quote template → products → send wizard;
    - an offline conflict screen;
    - kanban stage-share bar;
    - command menu Recent and Suggested;
    - undo for deletes;
    - about 53 inputs with no focus ring.

## 7. Recent work before W24 (for context)
- A "Name pronunciation" field on contacts (`person.name_pronunciation`, migration `20270102010000_w23g_person_name_pronunciation.sql`). Agents see it as "Say it: …" in the call popup and on call mode.
- Server-sent-event streams (`/events/stream`, `/telephony/stream`, `/wallboards/:id/stream`) accept `?access_token=&tenant=`, because EventSource cannot send headers. The allowed paths are in `apps/api/src/core/auth/query-auth-path.ts`.
- `.env.example` documents the `META_*`, `PLATFORM_PAYMENT_*` and `WFM_*` settings.
- W24 test records in `kasuwa_dev` were deleted at the user's request: ticket TK-43, the "Discovery call" booking page, the "Demo fake dialler" connection, and contact "Adaeze Nwosu" with her test calls.

## 8. How to start
1. Read `CLAUDE.md`, `docs/ARCHITECTURE.md`, this file, and `docs/streams/W24-missing-screens.md`.
2. `git checkout dev && git pull`. Check that Postgres and Redis are up: `docker ps`, and start the two containers if needed.
3. Optionally run the full web and API suites once, one at a time, to confirm the merged state.
4. Ask the user what is next. The natural next step is the follow-ups in section 6. Use the same pattern: brief in `docs/streams/`, at most 2 agents, review and screenshots before merge, clean up afterwards.
