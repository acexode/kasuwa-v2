# Kasuwa architecture contract

Every stream builds on the contracts in this file. If you have to deviate, report it to the orchestrator. Do not deviate silently.

## 1. Stack

| Layer | Choice |
|---|---|
| Runtime | Node 22+ (this machine runs Node 26), TypeScript strict |
| Monorepo | npm workspaces: `apps/*`, `packages/*` |
| API | NestJS 11 (`apps/api`), REST first; GraphQL added later by stream S3 |
| DB | PostgreSQL 16 + pgvector. Drizzle ORM is the query builder. Migrations are plain SQL run by our own runner (`apps/api/src/core/db/migrate.ts`) |
| Queue / jobs | BullMQ on Redis. Workers run in `apps/api/src/worker.ts`, a separate process from the HTTP server |
| Realtime | SSE at `GET /api/v1/events/stream` |
| Web | Next.js 15 App Router, React 19 (`apps/web`), TanStack Query, Tailwind CSS 4, Radix primitives, `next-intl` (ICU messages) |
| Shared code | `packages/shared`: types, zod schemas, filter DSL, expression language, constants |
| UI kit | `packages/ui`: design tokens, components, icons (lucide-react) |
| Tests | vitest everywhere (`unplugin-swc` for Nest decorators); Playwright for e2e later |
| Auth crypto | `@node-rs/argon2` (argon2id), `jose` (JWT, ES256) |

## 2. Repo layout

```
apps/api/src/
  main.ts                 HTTP bootstrap
  worker.ts               BullMQ worker bootstrap
  core/                   foundation (S0 owns): db, tenancy, auth, request-context, metadata, records, events, http, config
  modules/<module>/       feature modules; each stream owns its folders
apps/web/src/
  app/(auth)/...          sign-in, sign-up
  app/(app)/[tenant]/...  authenticated app, one tenant slug per URL
  features/<feature>/     feature UI; each stream owns its folders
  lib/                    api client, query client, i18n
packages/shared/src/      contracts (additive changes only)
packages/ui/src/          design system
db/migrations/            YYYYMMDDHHMMSS_<stream>_<what>.sql
```

## 3. Tenancy model

`tenant → business_unit → programme → team → user`.

- A **programme** is the BPO client-programme boundary. Non-BPO tenants get a single default programme.
- `user` is a **global identity**. Membership is `tenant_member(tenant_id, user_id, status, ...)`. Programme access is `programme_member(tenant_id, programme_id, user_id, skills text[])`.
- Every tenant-data table has `tenant_id uuid not null`. Programme-scoped tables also have `programme_id uuid` (nullable means tenant-wide).

## 4. Row-level security (the isolation guarantee)

- There are two database roles. `kasuwa_owner` runs migrations. `kasuwa_app` is used at runtime, is `NOBYPASSRLS`, and does not own the tables.
- Every request runs inside a transaction opened by `withTenantTx(ctx, fn)`. It sets:
  - `set_config('app.tenant_id', ctx.tenantId, true)`
  - `set_config('app.user_id', ctx.userId, true)`
  - `set_config('app.programme_ids', '{uuid,uuid}', true)` (the user's programmes; `'*'` means all programmes, for tenant admins)
- Standard policy, applied to every tenant table through a helper SQL function in the foundation migration:

  ```sql
  tenant_id = current_setting('app.tenant_id', true)::uuid
  AND (programme_id IS NULL OR kasuwa_programme_visible(programme_id))
  ```

  Tables without `programme_id` use the tenant clause only.
- Global tables (`user`, `tenant`, `session`) have no tenant RLS. They are only accessed by auth services through a dedicated repository.
- The isolation test suite (`apps/api/test/isolation/`) creates 2 tenants × 2 programmes and asserts there is no cross-access through every route. Every stream adds cases for its own routes.

## 5. Request context

- `RequestContext = { tenantId, userId, memberId, programmeIds: string[] | '*', roleIds: string[], permissionFlags: Set<string>, locale, timeZone, actor: { type: 'user'|'api_key'|'agent'|'system'|'workflow', id } }`
- It is carried in `AsyncLocalStorage`. Read it with `getRequestContext()`. Guards populate it from the JWT or API key. The tenant is resolved from the `X-Kasuwa-Tenant` header (the web app sends the tenant slug from its URL).

## 6. HTTP API conventions

- Base path is `/api/v1`. The web app proxies `/api/*` to the API through a Next.js rewrite, so everything is same-origin.
- Auth:
  - `POST /auth/signup`, `POST /auth/login` → `{ accessToken }`, and set the httpOnly refresh cookie
  - `POST /auth/refresh`, `POST /auth/logout`
  - `GET /auth/me` → user plus tenant memberships
  - The access token is an ES256 JWT that lives 15 minutes, sent as `Authorization: Bearer`.
- List responses:
  ```json
  { "data": [...], "pageInfo": { "endCursor": "...", "hasNextPage": true }, "totalCount": 123 }
  ```
  Single-record responses are `{ "data": {...} }`.
- Errors use RFC 7807 `application/problem+json`: `{ type, title, status, detail, errors?: [{ field, message }] }`.
- Pagination is a keyset cursor (opaque base64). `limit` defaults to 50, max 200.
- POST endpoints honour `Idempotency-Key`. Responses are stored 24h in the `idempotency_key` table.
- PATCH honours `If-Match` against the record's `updated_at` version, returning 412 on conflict.

## 7. Metadata engine and records API (foundation; extended by S3)

**Tables**
- `object_metadata(id, tenant_id, universal_id, api_name, label_singular, label_plural, description, icon, is_system, is_custom, is_active, programme_scoped, storage text check in ('table','generic'), table_name, label_identifier_field, duplicate_criteria jsonb, created_at, updated_at)`
- `field_metadata(id, tenant_id, object_id, universal_id, api_name, label, description, icon, type, is_system, is_custom, is_nullable, is_unique, default_value jsonb, options jsonb, settings jsonb, relation jsonb, is_active, position)`

**Standard objects** ship as system metadata rows, seeded per tenant, backed by real tables: `company`, `person`, `opportunity`, `note`, `task`, `attachment`, `timeline_activity`. Each standard table has a `custom jsonb` column that holds custom fields.

**Custom objects** live in `custom_record(id, tenant_id, programme_id, object_id, data jsonb, position, created_by, updated_by, created_at, updated_at, deleted_at)`. When a field is marked filterable, it gets a generated expression index.

**Field types** come from `packages/shared/src/metadata/field-type.ts`: `TEXT, NUMBER, NUMERIC, BOOLEAN, DATE, DATE_TIME, SELECT, MULTI_SELECT, RATING, CURRENCY, ADDRESS, EMAILS, PHONES, LINKS, FULL_NAME, ACTOR, RICH_TEXT, FILES, ARRAY, RAW_JSON, UUID, RELATION, MORPH_RELATION, POSITION, FORMULA`.
- Composite values are stored as JSON objects. Money is stored as `{ amountMinor: string (bigint), currencyCode }`.

**Records API**
- `GET /records/:object` (query params `filter` (JSON), `sort`, `cursor`, `limit`, `withDeleted`)
- `POST /records/:object/query` (filter in the body)
- `GET|PATCH|DELETE /records/:object/:id` (DELETE is a soft delete; `?hard=true` destroys)
- `POST /records/:object` (create), `POST /records/:object/batch`
- `POST /records/:object/:id/restore`
- `POST /records/:object/aggregate` (group-by plus aggregate operations)

S3 adds `/duplicates` and `/merge`.

**Filter DSL** (`packages/shared/src/filter`):

```ts
type Filter = { and?: Filter[]; or?: Filter[]; not?: Filter } | { [fieldPath: string]: { [op in FilterOp]?: unknown } }
```

- Operators: `eq neq gt gte lt lte in nin contains notContains startsWith isEmpty isNotEmpty between relative`.
- A field path may include a composite subfield, e.g. `name.firstName`, `amount.amountMinor`.

**Metadata API**
- `GET|POST /metadata/objects`, `PATCH|DELETE /metadata/objects/:id`
- `GET|POST /metadata/objects/:id/fields`, `PATCH|DELETE /metadata/fields/:id`

## 8. Events (outbox)

- Any service that changes data writes `outbox_event(id, tenant_id, type, object, record_id, payload jsonb, actor jsonb, created_at, dispatched_at)` in the same transaction.
- A dispatcher job publishes outbox events to the BullMQ queue `events`. Subscribers register with `@OnKasuwaEvent('record.created', { object?: 'company' })`.
- Standard event types: `record.created | record.updated | record.deleted | record.restored | record.destroyed`. The `updated` payload is `{ before, after, changedFields }`.
- Consumers include timeline, audit, workflows, webhooks, search indexing and realtime SSE fan-out.

## 9. Permissions (foundation core, extended by S1)

- `role(id, tenant_id, universal_id, label, description, is_editable, can_read_all, can_create_all, can_update_all, can_soft_delete_all, can_destroy_all, can_update_settings, parent_role_id)`
- `role_assignment(tenant_id, role_id, target_type, target_id)`
- `object_permission(role_id, object_id, can_read, can_create, can_update, can_soft_delete, can_destroy)`
- `field_permission(role_id, field_id, can_read, can_update)`
- `role_permission_flag(role_id, flag)`
- `PermissionFlag` constants live in `packages/shared/src/permissions`.
- Enforcement:
  - `PermissionService.assertObject(ctx, object, action)`
  - `PermissionService.readableFields(ctx, object)` strips unreadable fields from responses
  - row-level rules are compiled into RLS (S1)

## 10. Web app conventions

- Routes live under `app/(app)/[tenant]/...`:
  - `objects/[object]` (index view)
  - `objects/[object]/[id]` (record page)
  - `settings/...`
  - `dashboards/[id]`
  - `workflows/[id]`
  - `inbox`
- `lib/api.ts` is a typed fetch client. It attaches the tenant header, refreshes the token on 401, and parses problem+json.
- The app shell (from S0-web) provides:
  - a left navigation sidebar fed by the navigation API (S4 fills this in)
  - the top bar
  - the command menu (⌘K) with a `registerCommand()` API
  - a side-panel host with `openSidePanel(page, props)`
  - a toast system
  - theme (light, dark, system)
  - an i18n provider
- Each feature registers its routes, commands and nav items in its own `features/<x>/` folder.

## 11. Streams and ownership

The authoritative list is `docs/streams/README.md`.
