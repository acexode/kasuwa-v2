# CLAUDE.md — rules for every agent working on Kasuwa

Read this file, then `docs/ARCHITECTURE.md`, then your stream brief in `docs/streams/`. The product scope is in `kasuwa-feature-spec.md`; research background is in `kasuwa-main.md`.

## 1. Licence rules (non-negotiable; every branch is scanned before merge)

The reference implementation is Twenty CRM, cloned at `../twenty` (that is `c:\dev\ideas\twenty`).

1. **You may read Twenty's AGPL source** to understand *what* a feature does and *how* it behaves (data shapes, edge cases, UX flows).
2. **You must write Kasuwa code independently.** Do not copy, translate or closely paraphrase Twenty code, comments, tests, SQL or file layouts. Our stack differs anyway (Next.js App Router, Drizzle, Postgres RLS, npm workspaces), so write it the Kasuwa way.
3. **Never open a file whose first line contains `@license Enterprise`.** Those files are commercially licensed. Check before reading, e.g. `head -1 <file>`. Whole areas that are Enterprise and therefore off-limits:
   - `twenty-server/src/engine/permissions/**`
   - `twenty-server/src/engine/core-modules/{billing,billing-webhook,enterprise,sso,event-logs}/**`
   - `twenty-server/src/engine/metadata-modules/{validation-rule,row-level-permission-predicate,related-record-path}/**` and their `flat-*` twins
   - `twenty-front/src/modules/settings/roles/role-permissions/rule-conditions/**` and `settings/security/components/sso/**`
   - any other file with the header

   Build these features from `kasuwa-feature-spec.md` and public Salesforce/Zoho documentation.
4. MIT packages (`twenty-ui`, `twenty-shared`, `twenty-sdk`, `twenty-apps`) may be studied freely. Do not vendor them without asking the orchestrator.
5. Never use the name "Twenty" in product code, UI copy or identifiers.

Violations are sent back to you to rewrite.

## 2. Out of scope / scope facts
- Kasuwa is **not a financial app**: no NIN/BVN fields or KYC.
- The **dialler** (`../relay` (older stale checkout at `../Dialler`)) and **WFM** are already built. Do not rebuild them. Integration points only, and only if your brief says so.
- **Read `docs/PLATFORM-ARCHITECTURE.md`** before any architecture or integration discussion. It describes the three systems (Kasuwa = main CRM, WFM, Relay = telephony), who owns what, what WFM actually exposes, and the open decisions.

## 3. Engineering conventions
- TypeScript strict everywhere. Named exports. `type` over `interface` unless declaration merging is needed. No `any` without a comment explaining why.
- npm workspaces (no pnpm/yarn). Run commands from the repo root with `-w <workspace>`.
- Use the shared contracts in `packages/shared`: field types, the filter DSL, the expression language, permission flags, the API envelope. If you need to change a shared contract, make an **additive** change and note it in your report.
- Every DB table that holds tenant data has `tenant_id` and an RLS policy (see ARCHITECTURE §4). No exceptions.
- Migrations are plain SQL files in `db/migrations/`, named `YYYYMMDDHHMMSS_<stream>_<what>.sql`. Never edit a migration that is already on `dev`.
- Tests: vitest. Every feature gets unit tests. API features also get integration tests against Postgres. Run with `--maxWorkers=2`. This machine is shared, so cap parallelism.
- UI: components from `packages/ui`, design tokens only (no hard-coded colours), all strings through i18n.
- **Never use a raw HTML form control** (`<select>`, `<input type="checkbox">`/`radio`, `<button>` styled as a control, `<textarea>`, date inputs) where `packages/ui` has a component for it: use `Select`, `Switch`, `Button`, etc. If the component you need is missing, add it to `packages/ui` rather than falling back to the browser default. 
- **Never use the browser's `window.confirm` / `alert` / `prompt`.** Ask with the in-app dialogs: `useConfirm()` and `usePrompt()` from `apps/web/src/shell/confirm.tsx` (both are `await`-able).
- Keep comments short; explain *why*, not *what*.

## 4. Infrastructure on this machine
- Postgres 16 (with pgvector) at `localhost:5440`, Redis at `localhost:6390`. Both are started by the orchestrator from `docker-compose.yml`.
- **Do not run `docker compose up/down/restart`.** Other projects share Docker on this machine.
- Each stream uses **its own database**: `kasuwa_<stream>` (e.g. `kasuwa_s3`). Create it with `npm run db:create -w @kasuwa/api -- kasuwa_<stream>` once the API foundation exists. Never use another stream's database.
- **Windows drive-letter trap:** always run `npm install` and tests from an **upper-case** `C:\` path. In Git Bash, use `cd /c/...`. In PowerShell, use `Set-Location C:\...`. If npm runs from a lower-case `c:\` path, the workspace junctions record lower-case targets. Node then loads React and vitest twice, giving "Invalid hook call", "reading 'useRef' of null" or "Invalid Chai property". Fix: delete `node_modules/@kasuwa/*` and re-run `npm install` from `C:\`.
- Ports: API 4100, web 3100. If you need to run a server in parallel with other streams, use `PORT=41xx` / `31xx` with your stream number (e.g. stream 3 → API 4103, web 3103). Kill every process you start before you finish.

## 5. Git and reporting
- You work in your own git worktree and branch. Commit in small logical commits. End each message with:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- Do not merge, rebase onto, or push to `dev` or `main`. The orchestrator merges.
- Only touch files your stream brief says you own, plus additive changes to shared contracts. Need something outside your area? Write it in your report.
- Before you finish, make sure `npm run typecheck`, `npm run lint` and `npm test` pass for the workspaces you touched.
- Your **final message is your report to the orchestrator**. Include:
  - what you built (feature → files)
  - what is not done
  - decisions you made and why
  - any changes to shared contracts
  - open questions
  - test results (paste the summary lines)
- If you hit a decision that is genuinely not yours (it contradicts the spec or architecture), choose the most conservative option, record it under "Open questions", and keep going.
