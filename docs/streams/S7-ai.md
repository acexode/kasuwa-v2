# S7: AI layer, MCP, usage and credits, audit logs (spec K18, K23 credits and limits, K24)

## Off-limits in Twenty (Enterprise)
Do **not** open:
- `core-modules/{event-logs,billing,billing-webhook,enterprise}/**`
- `core-modules/admin-panel/admin-panel-ai-provider.resolver.ts`
- `core-modules/usage-limit/instance-override/**`
- any file in `core-modules/usage/` or `usage-limit/` that carries the Enterprise header (check the first line)

Design audit logs and credits from this brief.

## AGPL reference you may read
- `metadata-modules/{ai,skill,mcp-server,agent-chat-channel,flat-agent}`, `core-modules/{tool,tool-provider,code-interpreter}`, `api/mcp`
- `core-modules/usage-limit` (non-Enterprise files only)
- front `ai-chat/`, `ai/`, `mcp-servers/`, `skill-suggestion/`, `inbox/`

## API deliverables (`apps/api/src/modules/{ai,mcp,usage,audit}`)
1. **AI gateway**:
   - Provider abstraction on the Vercel AI SDK (`ai` package) with Anthropic (default), OpenAI, Google and an OpenAI-compatible adapter.
   - A model catalogue with per-model cost, context window and tier ("fast" vs "smart"), enabled per tenant.
   - **Data-policy filter**: a tenant can restrict models by provider or region (NDPA cross-border).
   - **PII redaction** before calls: card numbers, phones, emails, and fields marked sensitive. Reversible placeholders in responses.
   - Versioned prompt templates, a response cache, and full prompt/response audit retained per policy.
   - Every call goes through the gateway. With no API key configured, a deterministic **mock provider** runs, so tests and dev work offline.
2. **Credits and usage**:
   - Usage events: AI tokens (incl. cache tokens), workflow runs, code executions, emails sent, API requests, storage. Each is converted to credits through a configurable rate table.
   - `usage_event` and a rollup. Credit balance per tenant with grants (trial, top-up, compensation), rollover with a cap, and per-user allowances.
   - **Usage-limit framework**:
     - Kinds: rate (per second or minute), quota (per day, week or month or billing period), stock.
     - Subjects: tenant, member, API key, agent, workflow, logic function.
     - Redis counters with atomic Lua scripts. Admin overrides with an expiry.
     - A `UsageService.check()/record()` API for every stream.
   - Prices are shown in tenant currency (NGN default).
3. **AI chat**:
   - Threads and messages (`ai_thread`, `ai_message` with parts: text, tool call, tool result, reasoning).
   - Streaming over SSE. Title generation. Sharing a thread with members. Attachments (S4 files if merged).
   - The chat can query and act on CRM data through **tools**, within the user's permissions.
4. **Tool registry**:
   - Tools are declared with a zod schema, a permission flag and an `needsApproval` setting.
   - Built-in tools: search records, get record, create/update/delete record (approval required), list objects and fields, create view, create task, draft email, run workflow, summarise record (timeline plus notes plus emails), web search (a stub interface).
   - Lazy tool catalogue for large tool sets.
   - **Human approval** of write tools: the run pauses and the UI shows approve/edit/reject.
5. **Agents**:
   - Fields: name, prompt, model, tools allowlist, response schema, **an RBAC role** (agents are role targets, per ARCHITECTURE §9).
   - Triggers: record event or cron, throttled to 100 runs per agent per hour, batching events, with a self-caused-event loop guard.
   - Pausing tools: ask a question, request a form, propose an action.
   - Register the AI agent and classify workflow actions in S5's action registry (or expose the services and note it).
6. **Skills**: markdown playbooks, CRUD, loaded on demand into chat. Seed: deal review, meeting prep, CRM hygiene, record summary, QA review.
7. **MCP server** at `/api/mcp`:
   - Streamable HTTP via `@modelcontextprotocol/sdk`.
   - Exposes record and metadata tools with the caller's permissions.
   - Auth: API key, or OAuth 2.1 with PKCE, a discovery document and dynamic client registration (a minimal authorisation server in this module).
8. **MCP client**: register external MCP servers (URL plus auth), sync their tools into the registry, behind a feature flag.
9. **Record summaries and reply drafting** in the user's locale (English, French and Pidgin prompts included).
10. **Audit and event logs** (beyond Twenty):
    - Append-only `audit_event`, hash-chained (each row stores the hash of the previous row per tenant), partitioned by month.
    - Sources:
      - Outbox events: record CRUD.
      - Auth: login, logout and failed login (coordinate the event names with S1 through the outbox; you consume them).
      - Admin and config changes, impersonation, exports, sensitive-field views, file downloads.
    - Retention per tenant (1–1,095 days) with a cleanup cron. A filtering API, a live stream over SSE, **export to CSV**, and a chain-verification endpoint.

## Web deliverables (`apps/web/src/features/{ai,settings/{ai,usage,audit}}`)
- **AI chat side panel and full page**: composer, streaming, tool-call cards with approve/edit/reject, @record mentions, @skill chips, thread list.
- **"Ask AI" command** in ⌘K and on record pages, plus "Summarise" on the record header.
- **AI settings**: models and data policy, agents (editor, role, tools, triggers, run log), skills editor, MCP servers.
- **Usage settings**: credit balance, usage by type and member, limits editor.
- **Audit log viewer**: filters, live tail, export, and chain-verify status.

## Done when
- With the mock provider: gateway, redaction, tool permissions, approval pause/resume, agent triggers and loop guard, MCP tool calls (via the SDK client in tests), usage limits (rate and quota) and the audit hash chain are all tested.
- Isolation cases cover audit, AI threads and MCP.
