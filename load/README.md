# Load harness

Plan: `docs/LOAD-TESTING-PLAN.md`. Dependency-free Node 20+ (no k6 download); results go to `load/results/` (gitignored).

## Stack (never use the dev servers on 4100/3100 or `kasuwa_dev`)
From this worktree, upper-case `C:\` path, one run at a time, nothing else heavy running:

    $env:DATABASE_OWNER_URL = '<owner url with /kasuwa_load>'; $env:DATABASE_APP_URL = '<app url with /kasuwa_load>'
    $env:REDIS_URL = 'redis://127.0.0.1:6390/9'; $env:PORT = '4191'; $env:AUTH_THROTTLE_DISABLED = 'true'; $env:SEED_DEMO = 'false'; $env:WORKER_INLINE = 'false'
    npm run build -w @kasuwa/shared; npm run build -w @kasuwa/api
    npm run db:migrate -w @kasuwa/api
    node --max-old-space-size=2048 apps/api/dist/main.js          # API
    node --max-old-space-size=2048 apps/api/dist/worker.js        # separate worker process
    (web) API_URL=http://localhost:4191 next build, then next start -p 3191

## Run

    node load/seed.mjs                                 # tenant "load", 100k contacts, 20k accounts, 30k deals, 200k tasks
    node load/monitor.mjs --pids <api>,<worker> > load/results/monitor.csv    # in a second terminal
    node load/run.mjs contacts baseline
    node load/run.mjs contacts load --minutes 20
    node load/run.mjs contacts stress | spike
    node load/run.mjs mixed soak --minutes 60
    LOAD_RECIPIENTS=50000 node load/run.mjs campaign baseline

## Status against the plan
| # | Scenario | Script |
|---|---|---|
| 1 | Sign-in | `auth` (needs AUTH_THROTTLE_DISABLED; a separate check should measure the throttle itself) |
| 2 | Contact list/search/filter | `contacts` |
| 3 | Create/edit | `writes` |
| 4 | Inbox polling + SSE | `inbox` (written, never run) |
| 5 | Wallboard/report reads | `wallboard` (written, never run) |
| 6 | Telephony webhook burst | `telephony` (written, never run; creates a `fake` provider connection) |
| 7 | Campaign send | `campaign` (list members via API; sends through the real worker) |
| 8 | 100k import | `import` (written, never run; generates its own CSV, uses the upload API) |
| 9 | Public endpoints | `public` (written, never run; set LOAD_FORM_SLUG / LOAD_PAGE_SLUG, otherwise only the web home page and an anonymous API call are hit) |
| 10 | Mixed | `mixed` (contacts 60 %, writes 25 %, auth 15 %; inbox and wallboard join once written) |

Known limits: virtual users share the admin account (no multi-user seed yet), so per-user caches and permission paths are not exercised. Browser time-to-interactive on the 100k contact list is not measured.
