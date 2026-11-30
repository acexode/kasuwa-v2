# S2: Views, dashboards, import/export (spec K16, K22)

## AGPL reference you may read
- front `object-record/{record-table,record-board,record-calendar,record-index,record-filter,record-filter-group,advanced-filter,record-sort,record-group,record-merge,spreadsheet-import}`, `views/`, `dashboards/`, `page-layout/widgets/graph`
- server `metadata-modules/{view,view-field,view-filter,view-filter-group,view-sort,view-group,view-field-group}`, `modules/dashboard`, `core-modules/record-export`
- `twenty-shared/src/types/{ViewType,ViewFilterOperand,AggregateOperations,ObjectRecordGroupByDateGranularity}.ts`

## API deliverables (`apps/api/src/modules/{views,dashboards,import-export}`)
1. **Views**: `view(id, tenant_id, object_id, name, type TABLE|KANBAN|CALENDAR|LIST, icon, position, visibility PRIVATE|SHARED, owner_member_id, shared_with jsonb (roles, teams, programmes), filter jsonb (Filter DSL), sorts jsonb, group_by jsonb, settings jsonb)` and `view_field(view_id, field_id, position, width, is_visible, aggregate_op)`.
   - Settings cover: kanban group field, kanban column aggregate, calendar start/end fields and layout (day/week/month), hide empty groups, groups-as-tabs, compact mode.
   - CRUD, duplicate, reorder.
   - Seed default views ("All companies", "All people", "Pipeline" kanban by stage, etc.) during tenant bootstrap. Add a bootstrap hook, or a migration plus an onboarding event subscriber.
   - Favourites: a per-member list of records and views.
2. **Aggregates**: reuse the foundation aggregate endpoint. Add `countUnique`, `countEmpty`, `countNotEmpty`, `percentEmpty`, `percentNotEmpty`, `countTrue` and `countFalse` if missing. If you change it, do so additively and report it.
3. **Dashboards**:
   - `dashboard(id, tenant_id, title, layout jsonb, filters jsonb)` and `dashboard_widget(id, dashboard_id, type KPI|BAR|LINE|PIE|TABLE|RICH_TEXT|IFRAME|FUNNEL, grid jsonb, config jsonb)`.
   - Chart data endpoint: object, aggregate operation and field, primary and secondary group-by, date granularity (day/week/month/quarter/year, day-of-week, month-of-year), cumulative mode, filter, sort, omit nulls. Compute it on the server.
   - **Dashboard-wide filters** (beyond Twenty). Duplicate a dashboard.
4. **Report builder** (beyond Twenty): `report(id, type TABULAR|SUMMARY|MATRIX, object_id, columns, groupings (up to 2 rows + 1 column for matrix), aggregates, filter)`, a run endpoint that returns rows or a pivot, and export to CSV/XLSX.
5. **Scheduled delivery**: `report_schedule(report_or_dashboard_id, cron, tz, recipients, format CSV|XLSX|PDF)`. A BullMQ repeatable job renders the output and emails it through a `Mailer` interface (log driver in dev; S6 adds the real one).
6. **Export**: async job for records CSV/XLSX (respecting the view's filter, columns and readable fields), progress over SSE, a signed download URL; single-record export. Use `exceljs` for XLSX.
7. **Import (server side, beyond Twenty)**:
   - Upload CSV/XLSX, sheet and header row selection, column → field mapping (saved mapping templates), and per-row validation against field types.
   - Dedup: skip, update or create, based on unique fields or the object's duplicate criteria.
   - Runs as a resumable job with a progress, errors and downloadable rejected-rows file. Must handle 100k+ rows in batches.
8. **Bulk operations**: bulk update a field across selected IDs or a filter, bulk delete/restore, using the records API.

## Web deliverables (`apps/web/src/features/{views,dashboards,import}`)
- **Object index page** (`objects/[object]`), replacing the placeholder.
  - **View switcher**: create, rename, duplicate, delete, share.
  - **Table** on the `DataGrid` primitive: inline cell editors per field type, column add/hide/reorder/resize, sort, grouping with collapsible groups or tabs, aggregate footer per column, row selection with a bulk action bar, infinite scroll, realtime updates from SSE, optimistic edits.
  - **Kanban**: drag between columns, which updates the group field; column aggregates.
  - **Calendar**: month, week and day views; drag to reschedule.
  - **List view** (compact rows, good on mobile).
  - **Filter builder**: simple chips plus an advanced nested AND/OR editor with every operator, including relative dates; the filter is synced to the URL.
  - **Search-in-view** box.
- **Dashboards**: list page, grid editor with drag and resize, widget configuration side panel, and charts. Use a lightweight chart library (e.g. `recharts` or `visx`) and report the bundle cost.
- **Reports**: builder UI and results with pivot rendering.
- **Import wizard** (upload, sheet, header, map, validate, run, results) and **export** dialogs. Register "Import", "Export" and "Create view" commands in ⌘K.

## Done when
- API tests cover views, chart data, reports, import (including dedup) and export.
- Component tests cover the table, kanban and filter builder.
- On 10k seeded companies, the index page renders and scrolls smoothly (report the timings).
