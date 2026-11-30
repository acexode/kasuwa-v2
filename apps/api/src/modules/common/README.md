# S4 module APIs (record page, activities, notifications)

Import `S4Module` (`s4.module.ts`) once in the app module. It needs the foundation's `DbService` and `APP_CONFIG`.
Replace the no-op `TenantRoute` in `foundation.ts` with the real `@TenantRoute()` decorator after merging `dev`.

## `NotificationService.notify(tenantId, input)`

```ts
await notifications.notify(ctx.tenantId, {
  memberIds: [assigneeMemberId],       // tenant_member ids
  type: 'task.assigned',               // dotted; each type is toggleable per channel in preferences
  title: 'A task was assigned to you',
  body: task.title,
  link: '/objects/company/123',        // app-relative
  data: { taskId },                    // free JSON
  skipMemberId: ctx.memberId,          // do not notify the actor
});
```

Channels: `in_app` (default on), `web_push` (default on, skipped while the member has a tab open), `email` (default off;
delivered only if an `EMAIL_CHANNEL` provider is bound, S6 binds it). A wildcard preference row (`type = '*'`) sets a
member default for all types. `notify` never throws for delivery failures.

## Timeline

```ts
import { registerTimelineActivityType } from '../timeline/timeline.registry';
registerTimelineActivityType({ name: 'workflow.run.completed', label: 'Workflow finished', icon: 'workflow' });

await timeline.record(ctx, { name: 'email.received', target: { object: 'person', id }, linked: { object: 'email', id: emailId, name: subject }, properties: {} });
// inside an existing transaction:
await timeline.recordInTx(tx, ctx, { ... });
```

`TimelineService.handleRecordEvent(ctx, event)` is the subscriber entry point for `record.created|updated|deleted|restored`
(wire it with `@OnKasuwaEvent` once the dispatcher exists). Updates produce `properties.diff`; fields with
`field_metadata.audit_disabled = true` are skipped. Reads redact diff fields the viewer cannot read when a
`FIELD_READ_POLICY` provider is bound.

## Widget slot (layouts)

Widgets are rows in `page_layout_widget`. Built-in types: `FIELDS FIELD RICH_TEXT TIMELINE TASKS NOTES FILES EMAILS CALENDAR
RELATED_TABLE CHART IFRAME WORKFLOW_RUNS CUSTOM`. Other streams (S6: `EMAILS`, `CALENDAR`; S2: `CHART`; S5: `WORKFLOW_RUNS`)
register a web renderer with `registerWidget(type, Component)` from `apps/web/src/features/layouts/widget-registry.ts`.
`CUSTOM` widgets carry `config.component` and are rendered by app components. `conditional_display` is a filter-DSL
object evaluated against the record.

## Files

`StorageDriver` (`files/storage.ts`): `LocalDiskStorage` (dev, `FILE_STORAGE_DIR`) and `S3Storage` (`S3_BUCKET`, `S3_REGION`,
`S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`). Uploads: `POST /uploads`, `PUT /uploads/:id` with
`Upload-Offset`, `GET /uploads/:id` to resume. Requires flags `UPLOAD_FILE` / `DOWNLOAD_FILE`.

## Reminders

`TasksService.fireReminder(tenantId, reminderId)` is idempotent. `BullReminderScheduler` schedules delayed jobs on queue
`task-reminders`; call `startReminderWorker(redisUrl, tasks)` from `worker.ts`.

## VAPID

Generate with `npx web-push generate-vapid-keys`; set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
