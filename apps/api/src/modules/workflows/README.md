# Workflows module (S5)

Contracts live in `packages/shared/src/workflow/` (zod schemas, graph validation, blueprint and approval types).
Import them through `./shared.ts` here (swap to `@kasuwa/shared` once S0 re-exports `./workflow`).

## Extending (S6, S7, S8)

**Actions** (`engine/registry.ts`): implement `ActionHandler` and call `registry.register()`.
- `run(settings, ctx)` receives settings with `{{trigger.x}}` / `{{steps.<id>.output.y}}` / `{{iterator.item}}` already resolved.
- Return `ok`, `branch`, `halt`, `wait` (delay, event, form, approval) or `iterate`.
- Resume of a waiting step is `resumeRun(def, state, stepId, payload, deps)`; the payload becomes the step output unless `resume()` is defined.
- Third-party step types must be named `ext.<name>`.
- S7 provides `AiPort` (`ai_agent`, `ai_classify` fail loudly until then). S6 provides `MailerPort`. S4 provides `NotificationPort`.

**Triggers** (`TriggerRegistry`): `{ type, matches(settings, event, now), buildPayload(event) }`, type `ext.<name>`.
Feed events to `routeEvent()` (event bus subscriber): it applies the loop guard and enqueues runs.

**Loop safety**: events written by workflow actions must carry `causation: { workflowIds, depth }` (taken from `state.causation`). `routeEvent` rejects cycles, depth > 5 and more than 20 runs per record per hour.

**Sandbox** (`modules/logic-functions/sandbox.ts`): `IsolatedVmSandbox implements SandboxPort`. Reuse it for any tenant code. CPU timeout, memory limit, no host globals, allowlisted `ctx.sdk.*`.

**Gating** (`gating/`): `PreWriteHookRegistry` is the proposed synchronous pre-write hook for the records write path (S0 to call `registry.run()` inside the write transaction; S3 validation rules register on it too). `createBlueprintHook()` throws `UnprocessableError` (HTTP 422).

## Not yet wired (needs S0 services)
Nest providers/controllers, the BullMQ queue and worker processors, Drizzle repositories, the `@OnKasuwaEvent` subscriber, REST routes. The engine, registries, gating, approvals, webhook delivery and sandbox are pure and fully tested; adapters bind them to the ports in `ports.ts`.
