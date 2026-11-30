# S4: Record page, layouts, navigation, activities, notifications (spec K7, K17, K26)

## AGPL reference you may read
- front `object-record/record-show`, `page-layout/`, `layout-customization/`, `conditional-availability/`, `side-panel/`, `navigation/`, `navigation-menu-item/`, `command-menu-item/`, `activities/{notes,tasks,files,timeline*}`, `advanced-text-editor/`, `mention/`, `web-push/`
- server `metadata-modules/{page-layout,page-layout-tab,page-layout-widget,navigation-menu-item,command-menu-item,timeline-activity-type}`, `modules/{note,task,attachment,timeline}`, `core-modules/{file,file-storage,web-push,tab-presence}`

## API deliverables (`apps/api/src/modules/{layouts,navigation,activities,files,notifications}`)
1. **Page layouts**:
   - `page_layout(id, tenant_id, type RECORD_PAGE|RECORD_INDEX|DASHBOARD|STANDALONE, object_id?, record_type_id?, role_ids[]?, programme_ids[]?)` with tabs (`grid|vertical`) and widgets.
   - Widget types: FIELDS (field groups), FIELD, RICH_TEXT, TIMELINE, TASKS, NOTES, FILES, EMAILS, CALENDAR, RELATED_TABLE, CHART, IFRAME, WORKFLOW_RUNS, CUSTOM (app component slot).
   - Grid position, `conditional_display` expression (S3's expression language; a simple field-equals evaluator until it lands).
   - Resolution order: most specific layout for the role, programme and record type. Default layouts are seeded per standard object.
2. **Navigation menu**: tenant-level and per-member items: VIEW, OBJECT, RECORD, DASHBOARD, LINK, FOLDER, SECTION. Ordering, nesting, and an icon per item. Seed defaults.
3. **Command menu items**: tenant-configurable commands — run workflow, open link, create record of type X. Availability: global, object, single record or selection, with conditions. Served to the web registry.
4. **Notes**: rich-text body (tiptap JSON plus markdown plus plain text for search), and multi-record targets (polymorphic).
5. **Tasks**: status, assignee, due date and **reminders**. Reminders are a BullMQ delayed job that creates a notification and sends a push.
6. **Mentions**: parse mention nodes on note, task and comment save, then notify the mentioned members.
7. **Comments/feed on records**: `record_comment` with threading and mentions.
8. **Attachments/files**:
   - Storage driver interface with local disk (dev) and S3 implementations.
   - **Resumable uploads** (tus protocol or chunked multipart), image compression on upload, and MIME allowlist plus size limits.
   - Signed short-lived download URLs.
   - FILES field type support.
   - Permission flags UPLOAD_FILE and DOWNLOAD_FILE.
9. **Timeline**: extend the foundation subscriber.
   - Activity types are registered in metadata: created, updated (field diffs), deleted, restored, note/task linked, attachment linked, plus a registration API so S5, S6 and later streams add theirs.
   - Fields the viewer cannot read are hidden.
   - Per-field opt-out of audit.
10. **Notifications**:
    - `notification(id, tenant_id, member_id, type, title, body, link, read_at)` with a list API, mark read, and mark all read.
    - Per-member preferences per type × channel (in-app, web push, email).
    - Web push (VAPID, the `web-push` library) with tab-presence suppression. A `NotificationService.notify()` API for every stream.

## Web deliverables (`apps/web/src/features/{record-page,layouts,activities,navigation,notifications}`)
- **Record page** (`objects/[object]/[id]`), replacing the placeholder:
  - Header: record identifier, avatar or icon, quick actions.
  - Tabs and a widget grid rendered from the resolved layout.
  - Prev/next navigation through the current view.
  - A field widget with inline editing per field type, reusing S2-style cell editors (if S2's are not merged yet, build simple editors in `features/record-page/field-editors` and note it).
- **Layout customisation mode**: drag and resize widgets, add or remove widgets and tabs, configure a widget in the side panel, save per layout.
- **Notes and tasks**: tiptap editor with slash commands, mentions, images and files. Task list with status toggle, due dates, assignee, and "my tasks" page.
- **Activity tools**: comments thread, files widget with upload progress and a previewer, timeline widget.
- **Navigation**: data-driven sidebar (replaces the static NavRegistry entries; keep the registry API working), favourites section, and a navigation editor.
- **Notification centre**: bell, panel, preferences page, and service-worker push.
- **Side-panel pages**: record preview (open a record without leaving the list), quick create.

## Done when
- API tests cover layouts resolution, nav, notes/tasks/reminders, uploads (including resume), timeline and notifications.
- Component tests cover the record page, layout editor and editor.
