# S0-api: platform foundation

You build the foundation that 8 parallel streams will build on next. **Quality and clear extension points matter more than breadth.** Every later stream depends on your contracts, so follow `docs/ARCHITECTURE.md` exactly.

**Twenty reference to read** (AGPL; skip any file with the Enterprise header):
- `twenty-server/src/engine/metadata-modules/{object-metadata,field-metadata}`
- `twenty-server/src/engine/api/rest`
- `twenty-server/src/engine/core-modules/{auth,user-session,jwt,workspace,user-workspace}`
- `twenty-shared/src/types` (FieldMetadataType, composite types), `twenty-server/src/engine/core-modules/record-position`, `trash-cleanup`

Remember: understand the behaviour, then write our own design.

## Deliverables (in this order; commit after each)

1. **Workspace setup**
   - `packages/shared` (`@kasuwa/shared`) with build/typecheck/test scripts.
   - `apps/api` (`@kasuwa/api`) as a NestJS 11 app with vitest and unplugin-swc.
   - Root scripts work: `npm run typecheck|lint|test|build`.
   - ESLint flat config at the root (typescript-eslint, recommended rules) shared by all workspaces.
2. **`@kasuwa/shared` contracts**
   - `metadata/field-type.ts`: the enum plus zod schemas for each composite value (currency, address, emails, phones, links, full name, actor, rich text, files).
   - `filter/`: the Filter DSL types, a zod schema, and an evaluator over plain JS objects (S2 and S5 will reuse it).
   - `permissions/flags.ts`: PermissionFlag constants. Copy the list from spec K3 and add Kasuwa ones.
   - `api/envelope.ts`: list and single envelopes, ProblemDetails.
   - `ids.ts`: uuidv7 helper.
3. **DB core** (`apps/api/src/core/db`)
   - Drizzle setup with two connection pools: an owner URL for migrations and an app URL for runtime.
   - The migration runner (`npm run db:migrate -w @kasuwa/api`) applies `db/migrations/*.sql` in lexical order and tracks them in `_kasuwa_migrations`.
   - `npm run db:create -w @kasuwa/api -- <dbname>` creates the database, the roles if missing (`kasuwa_owner` and `kasuwa_app`; see `.env.example`), and grants.
   - `withTenantTx(ctx, fn)` implements ARCHITECTURE §4.
   - The foundation migration creates the helper SQL function `kasuwa_programme_visible(uuid)`, plus a helper `kasuwa_enable_tenant_rls(table regclass, programme_scoped bool)` that other migrations call to apply the standard policy.
4. **Tenancy**
   - Tables: `tenant` (id, slug unique, name, region, default_locale, default_currency, default_time_zone, status, settings jsonb), `business_unit`, `programme`, `team`, `team_member`, `tenant_member`, `programme_member`. RLS applies wherever the table holds tenant data.
   - On signup, create the tenant, a default BU, a default programme, the "Admin" and "Member" roles, and the standard-object metadata. Then seed a few demo records, but only when `SEED_DEMO=true`.
5. **Auth**
   - Global `user` table (email unique, password_hash, name, locale, time_zone, email_verified_at).
   - `session` table (hashed refresh token, user agent, IP, last_active_at, revoked_at, revoke_reason).
   - Endpoints: signup, login, refresh (with rotation and a reuse grace window), logout, and `GET /auth/me`.
   - Use argon2id for passwords and ES256 JWTs. Generate the key on first boot and store it encrypted with AES-256-GCM under `ENCRYPTION_KEY`.
   - Guards: `JwtAuthGuard` and `TenantGuard`. `TenantGuard` resolves `X-Kasuwa-Tenant` and checks membership, then builds the RequestContext (ARCHITECTURE §5).
   - Throttle the auth endpoints (Redis token bucket).
   - Leave hooks for S1 (2FA, SSO, API keys): a pluggable `AuthStrategyRegistry` is enough.
6. **Permissions core** (ARCHITECTURE §9)
   - Tables plus `PermissionService` (assertObject, readableFields, updatableFields, hasFlag), with results cached per request.
   - The Admin role gets everything. The Member role gets CRUD on standard objects but not settings.
7. **Metadata engine** (ARCHITECTURE §7)
   - `object_metadata` and `field_metadata` tables.
   - A `MetadataService` with a per-tenant cache in Redis, versioned and invalidated on change.
   - The metadata REST API, with zod validation of field options and settings per type.
   - Custom object creation (stored as generic `custom_record`). Custom fields on standard objects (stored in `custom` jsonb).
   - Every metadata row has a stable `universal_id`, used later for sandbox sync and apps.
8. **Standard objects**
   - Tables: company, person, opportunity, note (plus note_target), task (plus task_target), attachment, timeline_activity.
   - Use the fields from spec K4. The opportunity stage is a SELECT field with options. All tables have `position`, `created_by`/`updated_by` (actor jsonb), `deleted_at` and `custom jsonb`.
   - Programme-scoped: person, company, opportunity, note, task, attachment.
9. **Records API** (ARCHITECTURE §7): one generic implementation that works for both standard (table-backed) and custom (generic) objects.
   - Compile the filter DSL to SQL safely (parameterised; field paths validated against metadata).
   - Keyset pagination, multi-field sort, soft delete/restore/destroy, batch create.
   - Aggregate endpoint: count, sum, avg, min and max, grouped by up to 2 fields; date grouping by day/week/month/quarter/year.
   - Strip fields the caller may not read. Reject writes to fields the caller may not update.
   - Honour `Idempotency-Key` and `If-Match`.
   - Record position: a float, with `first`/`last` semantics.
10. **Events**
    - The outbox table plus a dispatcher. BullMQ queues and `worker.ts`. The `@OnKasuwaEvent` decorator.
    - The SSE endpoint `GET /api/v1/events/stream`, which pushes `record.*` events the user is allowed to read for the current tenant, via Redis pub/sub.
11. **Timeline**: a subscriber that writes `timeline_activity` rows for record created, updated (with diff) and deleted, including linked notes and tasks.
12. **Trash cleanup cron**: purge records past `tenant.settings.trashRetentionDays` (default 14).
13. **Isolation test suite** (`apps/api/test/isolation/`) as described in ARCHITECTURE §4. Write it so other streams can add routes to a table-driven list.
14. **OpenAPI**: `@nestjs/swagger` served at `/api/v1/openapi.json`, including the generic records routes.
15. **Docs**: `apps/api/README.md` covers how to run, test and add a module, a migration and an isolation case. Keep it short; the next 8 agents read it.

## Environment
- `.env.example` is at the repo root. Your database is `kasuwa_s0`. Postgres is on 5440 and Redis on 6390, both already running. Do not touch docker.

## Definition of done
- All the above have tests.
- The isolation suite passes.
- Typecheck and lint are clean.
- `npm run dev -w @kasuwa/api` boots and `curl /api/v1/health` returns OK.
- The report follows CLAUDE.md §5.
