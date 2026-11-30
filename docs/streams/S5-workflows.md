# S5: Workflows, approvals, stage gating, webhooks, logic functions (spec K15, K5 gating)

## AGPL reference you may read
- server `modules/workflow/**`, `core-modules/{workflow,logic-function,server-route-trigger,cron,pending-wake-up}`, `metadata-modules/{webhook,logic-function,route-trigger}`
- `twenty-shared/src/workflow/**` (MIT)
- front `workflow/**`, `logic-functions/`, `settings/developers`

## API deliverables (`apps/api/src/modules/{workflows,approvals,webhooks,logic-functions}`)
1. **Model**: `workflow`, `workflow_version` (DRAFT|ACTIVE|DEACTIVATED|ARCHIVED; `trigger` jsonb, `steps` jsonb graph; definition hash), `workflow_run` (status ENQUEUED|RUNNING|WAITING|COMPLETED|FAILED|STOPPED; state jsonb with per-step status, output and logs), and an edit lock. Use zod schemas in `@kasuwa/shared/workflow`.
2. **Triggers**:
   - record created/updated/deleted/upserted, with field filter and record filter (Filter DSL)
   - manual: global, single record or bulk, shown in ⌘K
   - cron, in the tenant time zone
   - inbound webhook (`/api/v1/hooks/workflows/:id`, optional API-key auth, body schema)
   - **date-relative** ("N days before/after <date field>")
   - **form submitted** (public form endpoint)
   - Add a trigger registry so S6 and others can add theirs (email received, etc.).
3. **Actions**:
   - Records: create/update/delete/upsert/find, and pick record (random, round-robin or load-balanced by count).
   - Messaging: send email via a `Mailer` interface (log driver until S6), create task, notify member (S4 `NotificationService` if merged, otherwise an interface).
   - Integration: HTTP request; code (sandboxed TypeScript in `isolated-vm`, with CPU, memory and time limits and an allowlisted SDK); call logic function.
   - Flow control: filter, if/else, iterator (max 10k), delay (duration or until a date), wait-for-event (with a timeout), form (human input pauses the run), **approval** (see 4).
   - AI agent and classify: a stub interface, which S7 implements.
   - Add an action registry so other streams can add actions.
4. **Approval processes** (beyond Twenty):
   - `approval_process(object, entry criteria, steps[])`. Each step has approvers (user, role, manager-of-submitter, queue), mode (any or all, serial or parallel), escalate-after timeout and delegate.
   - Lock the record while it is pending.
   - Approve/reject API with comments.
   - Usable standalone (a "Submit for approval" command) and as a workflow action.
5. **Stage gating / Blueprint** (beyond Twenty; spec K5, user story US-5):
   - `transition_def(object, field (select), from_option, to_option, requirements: { requiredFields[], requiredAttachments, checklist[], approvalProcessId?, maxDurationHours?, condition (expression) })`.
   - Enforced **synchronously in the records write path**. Add a pre-write hook, additively and coordinated with S3's validation hook; if both need it, make one hook registry.
   - `GET /records/:object/:id/transitions` returns the valid next transitions with any missing requirements.
   - Writes to gated fields bypassing a transition return 422.
6. **Execution engine**:
   - BullMQ with per-tenant fairness: per-tenant concurrency limit and group rate limiter.
   - Persisted run state. Re-enqueue every N steps. A stale-run recovery cron.
   - Per-step retry (0–3, with backoff) and continue-on-failure. Stop and retry run APIs.
   - Loop guards: max depth and executions per record per hour, plus **cross-workflow cycle detection** that carries a causation chain in the event payload.
   - Run retention: keep the last 1,000 runs or 14 days per workflow.
7. **Versioning**: publish (draft → active, which deactivates the previous version), create a draft from any version, duplicate a workflow or a step. Runs stay on their version.
8. **Webhooks (outbound)**:
   - Subscribe by event pattern (wildcards).
   - HMAC-SHA256 signature with timestamp and nonce headers.
   - **Exponential backoff with up to 8 attempts, a dead-letter queue, a delivery log and a replay API** (beyond Twenty).
9. **Logic functions**: tenant-defined TypeScript functions (`isolated-vm`) with env vars or secrets (encrypted). Triggered by HTTP route (`/api/v1/fn/:tenant/:path`), cron, record event or workflow action. Timeouts and execution logs.
10. **Approval and gating events** go to the timeline (use S4's type registration API if it is merged, otherwise write timeline rows directly and note it).

## Web deliverables (`apps/web/src/features/{workflows,settings/developers}`)
- **Workflow list and editor**:
  - Canvas with `@xyflow/react`: trigger node, step nodes, if/else branches, iterator.
  - Per-step configuration in the side panel, with a variable picker (insert outputs from earlier steps), a Monaco code editor, and a test-run button.
  - Version switcher and publish.
- **Runs list** with step-by-step state, logs, retry and stop.
- **Approvals**: process builder, my-approvals inbox, approve/reject panel.
- **Blueprint editor** (per object and select field):
  - Visual state diagram of transitions with a requirements form per transition.
  - On the record page, show **only valid next-stage buttons**. Clicking one opens a dialog that collects missing requirements.
- **Developers settings**: webhooks (deliveries, replay) and logic functions (editor, logs).

## Done when
- Engine tests cover every trigger, action and flow-control type, plus retry, waits, approvals and loop detection.
- Gating is enforced via REST and GraphQL (if S3's GraphQL has merged; otherwise REST, and note it).
- UI tests cover the canvas and the blueprint dialog.
