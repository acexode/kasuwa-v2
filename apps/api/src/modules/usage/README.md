# Usage, credits and limits (S7)

`UsageService` is global; inject it anywhere.

```ts
// Before doing metered work. Rate limits consume here; quota, stock, credits and member allowances are tested.
const r = await usage.check({ tenantId, metric: 'email_sent', quantity: 1, memberId, subjects: [{ type: 'workflow', id }] });
if (!r.allowed) throw new TooManyRequests(r.reason, r.retryAfterMs); // rate_limited | quota_exceeded | stock_exceeded | no_credits | member_allowance_exceeded

// After the work. Writes usage_event + daily rollup, deducts credits (soonest-expiring grant first), advances quota counters.
await usage.record({ tenantId, kind: 'email_sent', quantity: 1, memberId, subjects: [...], meta: {} });
```

- Kinds are free text. Defaults in `usage.types.ts`: `ai_tokens`, `ai_cache_tokens`, `workflow_run`, `code_execution`, `email_sent`, `api_request`, `storage_mb`. Tenants override the credits-per-unit rate table through `PUT /usage/rates`.
- Limits (`usage_limit`): `rate` (counted at `check`), `quota` (counted at `record`, windows day/week/month/billing_period), `stock` (gauge, set with `setStock`). Subjects: tenant, member, api_key, agent, workflow, logic_function. `subjectId = null` means "each subject of that type gets its own counter".
- Overrides (`usage_limit_override`) raise a limit until `expires_at`.
- Credits are enforced only for tenants that hold at least one grant (`credit_grant`: trial, topup, compensation, plan, rollover). Rollover is capped by `usage_config.rollover_cap` (`rolloverExpired()`; call it from a daily cron).
- Redis counters use an atomic Lua script (`redis.ts`), so concurrent checks never overshoot.

HTTP: `GET /usage/balance`, `GET /usage/summary`, `POST /usage/grants`, `GET|PUT /usage/limits`, `DELETE /usage/limits/:id`, `POST /usage/limits/:id/override`, `PUT /usage/allowances/:memberId`, `PUT /usage/rates` (writes need the `BILLING` flag).

## Other S7 services other streams use

| Service | Use |
|---|---|
| `AuditService.log(ctx, 'export.created', { object })` | append to the hash-chained audit log. Outbox `record.*` and every other outbox event are consumed automatically by `AuditConsumer`. Event names S1 should emit: `auth.login`, `auth.logout`, `auth.login_failed`, `impersonation.started|ended`, `admin.*`, `file.downloaded`, `sensitive_field.viewed`, `export.created`. |
| `AiGateway.complete()/stream()` | every model call. Handles policy, redaction, limits, cache, usage and the prompt/response audit. |
| `AiAssistService.summariseRecord()/draftReply()/classify()` | single-shot helpers. |
| `AiAssistService.actions['ai.agent' \| 'ai.classify']` | descriptors (label, zod config, `run(ctx, config)`) for S5 to register in the workflow action registry. |
| `ToolRegistry.register()/upsert()` | add tools (zod schema, flag, `needsApproval`). They appear in chat, agents (allowlist) and, if named in `MCP_TOOLS`, MCP. |
| `AgentService.run(tenantId, agentId, input)` | run an agent now; `tickAll()` and `flushBatches()` are the cron entry points for the worker (every minute). |
| `AuditService.cleanup()` | daily cron: retention delete and partition creation. |
