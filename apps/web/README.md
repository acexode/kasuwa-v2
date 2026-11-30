# @kasuwa/web

Next.js 15 (App Router) shell for Kasuwa. UI kit is `@kasuwa/ui` (`packages/ui`). Dev: `npm run dev -w @kasuwa/web` (port 3100). The API is proxied from `/api/*` to `API_URL` (default `http://localhost:4100`; **read at build time** for `next start`).

Kit gallery (both themes): `/ui`. Bundle check: `npm run build -w @kasuwa/web && npm run bundle-size -w @kasuwa/web` (budget: 300 KB gzipped critical JS per route).

```
src/app/(auth)/…            sign-in, sign-up, create-workspace
src/app/(app)/[tenant]/…    authenticated routes; layout mounts <AppShell>
src/features/<x>/           YOUR code. Register everything in features/<x>/register.ts
src/shell/                  shell + registries (do not edit; extend through registries)
src/lib/                    api client, auth, format, preferences, theme, query client
messages/<locale>/<ns>.json one catalog file per feature
```

Rules: strings via i18n, colours via tokens (`bg-surface`, `text-fg-muted`, `border-border`, `bg-tag-green`...), components from `@kasuwa/ui`, skeletons not spinners, lazy-load anything heavy (`next/dynamic`, `React.lazy`).

## Add a feature
1. Create `src/features/<x>/` and a `register.ts` in it.
2. Add **one line** to `src/features/index.ts` (keep alphabetical): `import './<x>/register';`
3. Copy `src/features/_example/` for a worked example (dev-only).

## Add a route
Create `src/app/(app)/[tenant]/<path>/page.tsx` (server component, thin) that renders a client component from your feature folder. The shell (sidebar, top bar, ⌘K, side panel) is already around it. Fill the top bar from anywhere in your tree:
```tsx
<BreadcrumbSlot><Breadcrumb items={[{ label: 'People' }]} /></BreadcrumbSlot>   // @/shell/page-chrome
<PageActions><Button variant="primary">New</Button></PageActions>
```
Reserved route names (ARCHITECTURE §10): `objects/[object]`, `objects/[object]/[id]`, `settings/...`, `dashboards/[id]`, `workflows/[id]`, `inbox`. The `objects/*` pages are **placeholders** (`features/objects/`), wave 2 replaces them; keep the side-panel page id `record`.

## Add a nav item
```ts
import { registerNavItem } from '@/shell/registry/nav';
registerNavItem({ id: 'inbox', labelKey: 'inbox.nav', icon: 'inbox', href: (t) => `/${t}/inbox`, section: 'main', order: 20, mobile: true });
```
`section`: `main` | `objects` | `workspace` (or `registerNavSection`). `icon` is a name from `ICON_MAP` in the kit (or a lucide component). Data-driven nav (S4): `setNavSource('navigation-api', items)` replaces everything that source owns. Object links are currently produced by the shell from `GET /metadata/objects` (source `metadata`).

## Add a command (⌘K / Ctrl+K)
```ts
import { registerCommand } from '@/shell/registry/commands';
registerCommand({
  id: 'person.create',            // unique, dot-namespaced
  label: 'Create person',
  keywords: ['new', 'add'],       // fuzzy-searchable extras
  scope: 'global',                // 'global' | 'record' | 'selection'
  group: 'Create',
  shortcut: 'mod+shift+p',        // optional; also appears in the "?" help
  run: ({ push, close, openSidePanel, openPage }) => { push('/…'); },
});
```
- `record` / `selection` commands only list while a component called `useCommandScope('record')` / `('selection')` is mounted (record page, table with selected rows).
- From components use `useCommands(useMemo(() => [...], [deps]))` so they unregister on unmount.
- **Nested page**: return `{ id, title, placeholder?, commands: Command[] | (query, signal) => Promise<Command[]> }` from `run`.
- **Global record search (S3)**: `registerSearchProvider({ id, label, search: async (query, { signal, tenant }) => SearchResult[] })`. Called debounced for 2+ chars; results are `{ id, label, description?, href | run }`.

## Add a keyboard shortcut
```ts
useShortcut('mod+k', handler, { description: 'Open thing', scope: 'global' });   // @/shell/shortcuts
useShortcut('g p', goPeople, { description: 'Go to people' });                   // two-key sequence
```
`mod` = Cmd on macOS, Ctrl elsewhere. Unmodified shortcuts are ignored while typing in inputs (`allowInInput` to override). Shortcuts show in the `?` overlay grouped by scope.

## Add a side-panel page
```ts
registerSidePanelPage<{ id: string }>({
  id: 'ticket',                                   // namespaced by feature
  title: (p) => `Ticket ${p.id}`,
  load: () => import('./ticket-panel'),           // default export component; lazy
  fullPage: (p, tenant) => `/${tenant}/tickets/${p.id}`,   // enables "open as full page"
});
openSidePanel('ticket', { id });                  // @/shell/registry/side-panels; pushes on a stack, Back pops, Esc closes
```

## Talk to the API
```ts
import { api } from '@/lib/api';
const res = await api.get<ListResponse<RecordRow>>('/records/person', { query: { limit: 50 } });
await api.patch(`/records/person/${id}`, patch, { ifMatch: row.updatedAt });
```
Attaches the bearer token and `X-Kasuwa-Tenant`, refreshes once on 401, throws `ApiError` (`status`, `title`, `detail`, `fieldErrors`, `isValidation`, `isConflict`). Use TanStack Query; **start every query key with the tenant**: `qk(getTenant(), 'records', 'person')`. Types live in `lib/contracts.ts` (TEMP mirror, swap for `@kasuwa/shared`).

Tests: mock with MSW, `server.use(http.get('/api/v1/…', …))` (`src/test/msw.ts`), and render with `renderApp()` (`src/test/render.tsx`).

## Toasts and confirms
```ts
notify.success('Saved'); notify.error(err);           // @/shell/notify
const confirm = useConfirm();                          // @/shell/confirm
if (await confirm({ title: 'Delete?', danger: true })) …
```

## Translations
Catalogs: `messages/<locale>/<namespace>.json` (locales `en` source, `fr`, `pcm`; a missing key falls back to `en`). The file name is the namespace: `messages/en/tickets.json` → `useTranslations('tickets')`. ICU syntax (`{count, plural, one {# item} other {# items}}`). Add a locale in `src/i18n/config.ts` (`LOCALES`, `LOCALE_NAMES`; add RTL languages to the `RTL` set and `<html dir>` flips). The locale lives in the `kasuwa_locale` cookie, set by the user menu / preferences page.

## Formatting
`const f = useFormat()` → `f.money({ amountMinor, currencyCode })` (₦1,250,000.00), `f.number`, `f.date`, `f.dateTime`, `f.relative`; honours user locale, time zone and `weekStartsOn`. Pure versions in `lib/format.ts`. Money is always `{ amountMinor: string, currencyCode }`: never floats.

## Kit extension points (packages/ui)
- `DataGrid`: virtualised rows+columns, sticky first column, resizable columns, keyboard cell nav; plug CRM logic through `columns[].cell`, `onCellActivate`, `onEndReached`, `activeCell`. See the doc comment in `data-grid.tsx`.
- Tags: `<Tag color="green">` with `TAG_COLORS` (map option colours from metadata). Icons by name: `getIcon('users')`.
- Overlays need `TooltipProvider` (the app mounts it). Toasts: `toast()` from the kit, `<Toaster/>` is mounted by the app.

## Settings navigation (W5-C)

Every `/[tenant]/settings/*` page shows a grouped drawer (**User / Workspace / Other**) built from a registry in
`src/features/settings/nav/registry.ts`. The main sidebar keeps a single "Settings" entry.

```ts
import { registerSettingsPage } from '@/features/settings/nav/registry';

registerSettingsPage({
  group: 'workspace',                      // 'user' | 'workspace' | 'other'
  id: 'domains',                           // unique; re-registering replaces
  labelKey: 'settingsNav.pages.domains',   // absolute next-intl key (or `label` as a literal fallback)
  icon: Globe,                             // lucide component, or an ICON_MAP name
  href: (tenant) => `/${tenant}/settings/domains`,
  order: 30,                               // lower first inside the group (user ~10-99, workspace ~100-499, other 500+)
  flag: 'WORKSPACE',                       // optional permission flag; the entry is hidden without it
  match: 'prefix',                         // optional: 'exact' to highlight only on the exact path
});
```

- Call it from your feature's `register.ts` (imported by `features/index.ts`). Pages already shipped are listed in
  `features/settings/nav/pages.ts`; add rows there or register from your own module.
- Add the label to `messages/{en,fr,pcm}/settingsNav.json` under `pages.<id>`.
- A legacy `registerNavItem({ section: 'settings' | 'workspace', href: .../settings/x })` is bridged into the
  "Workspace" group automatically (deduplicated by href), and is hidden from the main sidebar.
- The layout is `app/(app)/[tenant]/settings/layout.tsx`; pages need no chrome of their own beyond `BreadcrumbSlot`.

### Settings page layout and attention dots (W20-A)

- Page frame: `SettingsPage` (breadcrumb, 32px title, description, optional `actions`, optional `aside` column of 296px).
  Put the rows in a `SettingsCard` with `SettingsBlock` children (220px label column, 24px padding, hairline between rows);
  side cards come from `settings/you-ui.tsx` (`AsideCard`, `AsideNote`, `AttentionBar`, `ToggleRow`, `LabelledSelect`).
- A page that needs the user's attention gets an amber dot in the sidebar (and on its collapsed group):
  `setSettingsAttention('my-page-id', true)` from `settings/nav/registry.ts`. The You pages are set by `nav/attention.tsx`.
