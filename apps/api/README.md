# @kasuwa/api

NestJS 11 API. Foundation code lives in `src/core/`; feature modules go in `src/modules/<name>/`.
Contracts: `docs/ARCHITECTURE.md`. Shared types/schemas: `@kasuwa/shared` (`packages/shared`).

## Run

```bash
cp .env.example .env                       # at the repo root; set the database name to kasuwa_<stream>
npm run db:create  -w @kasuwa/api -- kasuwa_<stream>   # roles, database, grants, extensions (idempotent)
npm run db:migrate -w @kasuwa/api                      # applies db/migrations/*.sql as kasuwa_owner
npm run dev -w @kasuwa/api                 # builds @kasuwa/shared, then API on PORT (4100); docs at /api/v1/docs
npm run worker -w @kasuwa/api              # outbox dispatcher + event subscribers + cron (or WORKER_INLINE=true in .env)
npm test -w @kasuwa/api                    # vitest, 2 workers; uses database <name>_test (created and migrated automatically)
```

`@kasuwa/shared` is consumed from `dist`: run `npm run build -w @kasuwa/shared` after changing it (the dev/worker scripts do; tests alias to its source).

## Core providers (global: inject anywhere, no module imports needed)

| Provider | Use |
|---|---|
| `DbService.withTenantTx(ctx, tx => ...)` | The only way to touch tenant data. Sets `app.tenant_id/user_id/programme_ids` for RLS. `withUserTx`, `withGlobalTx` for pre-tenant/global tables. Repositories take `tx` explicitly. Helpers `row/rows(tx, sql\`...\`)`, `toDate/toIso` (drizzle returns timestamps as text). |
| `@TenantRoute()` + `@Ctx() ctx` | Controller guard: JWT + `X-Kasuwa-Tenant` + membership, builds `RequestContext`. Use on every tenant route. |
| `RequestContext` | `{ tenantId, userId, memberId, programmeIds | '*', roleIds, permissionFlags, locale, timeZone, actor, userName?, causation? }`. `getRequestContext()` reads it from AsyncLocalStorage; `systemContext(tenantId)` for workers (full access). |
| `PermissionService` | `assertObject(ctx, object, action)`, `objectAccess`, `readableFields`, `updatableFields`, `stripUnreadable(readable, rec)`, `hasFlag/assertFlag(ctx, PermissionFlag.X)`, `loadActorGrants`, `assignRole`. Per-request cache; `TenantGuard` primes it. |
| `MetadataService` | `index(tenantId, tx?)` returns a cached `MetadataIndex` (`.object(api)`, `.field(obj, field)`); `createObject/createField/...`; `syncStandardObjects(tx, tenantId)`. Redis-versioned cache; call `invalidate(tenantId)` if you write metadata yourself. |
| `RecordsService` | `list/get/create/createMany/update/softDelete/restore/destroy/aggregate(tx, ctx, object, ...)`. Same code serves the REST API and other modules. Applies permissions, defaults, validation, outbox events and write hooks. |
| `RecordWriteHookRegistry` | Pre-write hooks (see below). |
| `OutboxService.emit(tx, ctx, { type, object?, recordId?, payload })` | Write an event in your transaction. |
| `@OnKasuwaEvent(type \| type[] \| 'record.*' \| '*', { object? })` | Subscribe a provider method. Runs in the worker, at least once: be idempotent (key on `event.id`). |
| `AuthStrategyRegistry` | `register({ name, authenticate(req) })` for API keys/OAuth; `registerLoginHook` for 2FA/SSO challenges. |
| `EncryptionService` | AES-256-GCM `encrypt/decrypt` with `ENCRYPTION_KEY`. |
| `ProblemException` helpers | `badRequest/forbidden/notFound/conflict/unprocessable(detail, errors?)`, `parse(zodSchema, input)`. Rendered as problem+json. |

## Records API semantics

- `GET /records/:object`, `POST /records/:object/query|aggregate|batch`, `POST /records/:object`, `GET|PATCH|DELETE /records/:object/:id`, `POST .../:id/restore`. `:object` is the singular api name (`company`, `person`, custom objects).
- Record = flat object keyed by field api name (relations appear as `companyId`). Money `{ amountMinor: "string", currencyCode }`. `ETag` = `updatedAt`; send `If-Match` on PATCH (412). `Idempotency-Key` on POST (24h replay).
- Filter DSL and sort (`name:asc,createdAt:desc`), keyset cursors, `limit` default 50 max 200, `withDeleted=true` to include trash.
- Custom fields on standard objects live in `custom` jsonb; custom objects in `custom_record.data`. `settings.indexed` creates an expression index.
- Fields you cannot read are removed from responses and cannot be filtered/sorted on (403); writing fields you cannot update is a 403.
- Aggregate numerics `sum/avg/min/max` are returned as strings (decimal-safe); `count` is a number.

## Write hooks (validation rules, stage gating)

```ts
@Injectable() class MyModule implements OnModuleInit {
  constructor(private hooks: RecordWriteHookRegistry) {}
  onModuleInit() {
    this.hooks.register({
      id: 'validation-rules', objects: '*' /* or ['opportunity'] */, ops: ['create', 'update', 'delete', 'restore'], order: 50,
      async run({ ctx, object, op, id, before, patch, tx }) {
        if (bad) throw new UnprocessableEntityException({ message: 'Rule failed', errors: [{ field: 'amount', message: '...' }] }); // 422
      },
    });
  }
}
```

Hooks run synchronously inside the write transaction, before the write, ordered by `order` (default 100), for single and batch writes. `delete` covers soft delete and destroy. `patch` is the submitted body; `before` is the stored record (null on create). Throwing aborts and rolls back the whole request. There is no upsert endpoint yet; when one is added it will call the same hooks.

## Events

`record.created|updated|deleted|restored|destroyed`; payload `{ record }` or `{ before, after, changedFields }`, plus `programmeId`, plus `causation: { workflowIds, depth }` when the acting `RequestContext` has `actor.type === 'workflow'` and a `causation`. Flow: outbox row (same tx) -> poller -> BullMQ queue `events` -> `@OnKasuwaEvent` handlers (timeline, realtime publisher built in) -> Redis pub/sub -> SSE `GET /api/v1/events/stream?access_token=&tenant=` (filtered per client by tenant, programme and read permission, fields stripped).

In tests, `OutboxDispatcher.dispatchPending({ inline: true })` runs handlers in-process (`drainEvents(app)` in `test/helpers/app.ts`).

## Add a feature module

1. `src/modules/<name>/<name>.module.ts` with controllers/providers; use `@TenantRoute()` on controllers, take `@Ctx() ctx`, call `this.db.withTenantTx(ctx, tx => ...)`.
2. Add the module class to `FEATURE_MODULES` in `src/modules/index.ts`.
3. Tables: a migration (below). Standard objects: `registerStandardObject({...})` (see `core/metadata/standard-objects.ts`), then `MetadataService.syncStandardObjects` runs for new tenants; for existing tenants call it from a one-off script.
4. Permissions: add flags to `packages/shared/src/permissions/flags.ts` (Admin receives all automatically).
5. Add routes to the isolation table.

## Add a migration

`db/migrations/YYYYMMDDHHMMSS_<stream>_<what>.sql`, plain SQL, run as `kasuwa_owner` (default privileges give `kasuwa_app` DML). Never edit one already on `dev`. Every tenant table needs `tenant_id uuid not null references tenant(id) on delete cascade` and:

```sql
select kasuwa_enable_tenant_rls('my_table');                 -- tenant clause only
select kasuwa_enable_tenant_rls('my_table', true);           -- + programme_id visibility
```

A test (`test/rls.test.ts`) fails if any table with `tenant_id` lacks RLS. Standard-object tables must also carry the base columns (see `20261127000400_s0_standard_objects.sql`) so the generic records engine works on them. Use uuidv7 ids from `@kasuwa/shared`.

## Add an isolation case

Append a row to `ISOLATION_CASES` in `test/isolation/routes.ts` (method, path built from the fixture, optional body, `list: true` for collection endpoints). The suite replays it as a foreign-tenant user, a foreign-tenant user with the victim's tenant header, and a same-tenant member of another programme, and asserts 403/404 or no leaked ids. Extend `test/isolation/fixture.ts` if you need victim data for a new object. A final test fails if any route in the OpenAPI document works without authentication.

## Notes and limits

- Drizzle is used as the query builder (`sql` templates) on two pools (owner for migrations/outbox/signing key, app for runtime); there is no typed table schema.
- Idempotency and unique checks are not race-proof under concurrent identical requests.
- Timeline `properties.diff` is not field-permission filtered yet (S1).
- Programme-level RLS for generic objects uses `custom_record.programme_id`; objects with `programmeScoped=false` store null.
