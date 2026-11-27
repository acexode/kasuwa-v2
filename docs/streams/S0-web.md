# S0-web: web shell and UI kit

You build the design system and the application shell that 8 feature streams will plug into next. They will build tables, kanban boards, record pages, workflow canvases, inboxes and settings pages, so the kit must cover those needs. Stream S0-api is building the backend at the same time. **Code against the HTTP contract in `docs/ARCHITECTURE.md` §6–7.** Until `@kasuwa/shared` exists on `dev`, mirror the types you need in `apps/web/src/lib/contracts.ts`. Mark that file `// TEMP: replace with @kasuwa/shared after wave-1 merge`. Do **not** create `packages/shared`.

**Twenty reference to read** (MIT, free to study, but write your own; do not vendor):
- `twenty-ui/src` (primitives, components, theme, design tokens)
- `DESIGN.md` at the twenty root: design principles. Read it for ideas, but our visual identity must be our own. No look-alike.

**Twenty reference to read** (AGPL):
- `twenty-front/src/modules/{command-menu,side-panel,navigation,keyboard-shortcut-menu,localization,ui}`

## Visual identity
- Kasuwa means "marketplace" (Hausa). The feel is warm, confident and fast.
- Primary colour: deep green (market and trust). Accent: warm amber.
- Neutral greys with a slight warm tint. Inter for UI text, 13–14px base, 4px spacing grid.
- Every colour comes from a token, defined in light and dark themes (`prefers-color-scheme` plus a manual override).
- Density matters: agents in contact centres live in this UI all day.

## Deliverables (commit after each)

1. **`packages/ui` (`@kasuwa/ui`)**
   - Tokens as CSS variables plus a Tailwind 4 theme preset: colours, spacing, radius, shadows, typography, z-index.
   - Components, built on Radix where relevant, all keyboard accessible, each with a vitest + Testing Library test:
     - **Actions and text input:** Button, IconButton, Input, Textarea, NumberInput, Select, Combobox/Autocomplete, MultiSelect, Checkbox, Switch, Radio.
     - **Pickers:** DatePicker, DateTimePicker, CurrencyInput, PhoneInput (E.164 with country select; default NG), Avatar and AvatarGroup.
     - **Tags and status:** Chip and Tag (with colour variants for select options), Badge.
     - **Overlays:** Tooltip, Popover, DropdownMenu (nested), Dialog, AlertDialog, Sheet/SidePanel.
     - **Navigation:** Tabs, Breadcrumb.
     - **Feedback:** Toast, Skeleton, Spinner, EmptyState, Banner/Callout, ProgressBar.
     - **Layout:** Card, Separator, ScrollArea, ResizablePanels.
     - **Utilities:** KbdShortcut, Icon (lucide-react wrapper), ColorPicker for option colours, IconPicker.
   - A plain `DataGrid` primitive: virtualised rows and columns (`@tanstack/react-virtual`), sticky header, sticky first column, resizable columns, a cell-render slot, keyboard cell navigation. Stream S2 builds the full table on top of it, so expose clean extension points rather than CRM logic.
   - A `/ui` preview route in `apps/web` that lists every component in both themes. This replaces Storybook for now.
2. **`apps/web` (`@kasuwa/web`)**: Next.js 15 App Router, React 19, TanStack Query, next-intl, Tailwind 4 with the `@kasuwa/ui` preset.
   - A rewrite of `/api/:path*` to `http://localhost:4100/api/:path*` (configurable with `API_URL`).
   - `lib/api.ts`: a typed client. It attaches the access token and the `X-Kasuwa-Tenant` header, refreshes once on 401, and parses problem+json into typed errors.
   - Auth pages (sign in, sign up, create workspace) and an auth context.
   - `/(app)/[tenant]/...` layout:
     - Collapsible left sidebar: tenant switcher, a search entry, nav sections from a `NavRegistry` (S4 later makes it data-driven), user menu.
     - Top bar with a breadcrumb slot and a page actions slot.
     - Mobile layout under 768px with a bottom nav.
   - **Command menu (⌘K / Ctrl+K)**:
     - A `registerCommand({ id, label, keywords, icon, scope: 'global'|'record'|'selection', shortcut?, run })` API.
     - Fuzzy search.
     - A search provider slot (S3 plugs in global record search).
     - Nested pages.
   - **Keyboard shortcut system**: a hook to register shortcuts, and a "?" help overlay grouped by scope.
   - **Side panel host**: `openSidePanel(pageId, props)`, a stack with back navigation, expand to full page. Pages are registered by features.
   - **Toast and confirm helpers.**
   - **i18n**: next-intl with ICU messages, the `en` source catalog plus `fr` and `pcm` (Nigerian Pidgin; a few strings is enough to prove plumbing), RTL support via `dir` from the locale, and a per-user locale switch.
   - **Formatting helpers**: numbers, currency (NGN default, e.g. ₦1,250,000.00), dates and relative time, with user time zone and first day of week.
   - **Theme switcher**: light, dark, system.
   - **Placeholder pages** for `objects/[object]` and `objects/[object]/[id]`. Render a simple list and detail from the records API using `DataGrid`. Wave 2 replaces these.
   - **Low-bandwidth discipline**: the shell's critical JS budget is under 300 KB gzipped (report the measured number); lazy-load heavy features; skeletons, not spinners.
3. **`apps/web/README.md`**: how to add a feature, route, command, side-panel page, nav item and translation. Keep it short; the next 8 agents read it.

## Environment
- Port 3100. For the API, either run a stub (MSW is fine for tests) or wait for S0-api; do not block on it.
- Do not touch docker.

## Definition of done
- Every component is tested, and the `/ui` preview renders in both themes.
- Sign-in flow works against the contract, using MSW mocks in tests.
- ⌘K, the side panel, shortcuts and i18n all work.
- `npm run build -w @kasuwa/web` passes, and typecheck and lint are clean.
- The report follows CLAUDE.md §5 and includes the bundle size.
