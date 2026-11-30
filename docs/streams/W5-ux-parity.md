# Wave 5: UX parity with Twenty (records, command menu, settings)

The user compared the running Kasuwa (:3100) against the running Twenty (:3000) and found these gaps:
1. **No way to create a record.** Import and export exist, but the "+ Create" button and the "⋯" options menu on the object index do nothing useful, and the command menu is incomplete.
2. **Record detail panel is wrong.** The record preview side panel (`features/record-page/record-panels.tsx`) dumps every field raw:
   - system fields (Id, Programme, Position, Deleted at) are shown
   - actors are shown as JSON (`{"id":…,"name":"System","source":"SYSTEM"}`)
   - the header is the lowercase api name ("company"), not the record's title
3. **Table cells show raw ids** for relations and similar fields (owner, programme, company and so on) instead of the related record's title.
4. **Settings are incomplete** compared with Twenty. Everything under Twenty's settings except Community, Documentation and Developers is in scope.

**The dialler is out of scope** (its code on this machine is stale). Do not touch `modules/telephony` behaviour beyond what your section says.

Twenty is the **UX reference** here. Run it at http://localhost:3000 to see the behaviour (create a workspace there), and read its front end for behaviour:
- `twenty-front/src/modules/object-record/{record-show,record-field,record-field-list,record-inline-cell,record-title-cell,record-table,record-index,record-board,record-picker}`
- `twenty-front/src/modules/{command-menu,command-menu-item}`
- `twenty-front/src/modules/settings/**` and `twenty-front/src/pages/settings/**`

Licence rules (CLAUDE.md §1) are unchanged:
- Read for behaviour, write your own code, and never copy.
- **Never open a file whose first line contains `@license Enterprise`.** In settings that means `settings/security/components/sso/**`, `settings/roles/role-permissions/rule-conditions/**`, parts of `settings/domains/**`, plus `billing` and `enterprise`. Check `head -1` first.
- MIT `twenty-ui` may be studied freely.

## Shared rules
- Use `@kasuwa/ui` components and design tokens only. All strings go through i18n with `en`, `fr` and `pcm` (natural Nigerian Pidgin).
- If an API you need is missing, add it **additively** in the module that owns that area, with integration tests and isolation cases. Migrations are `20261201HHMMSS_w5<x>_<what>.sql`, with each stream using only its own HHMMSS block: W5-A 01xxxx, W5-B 02xxxx, W5-C 03xxxx, W5-D 04xxxx.
- Every UI change gets component tests. Keep the existing tests green.
- The web app has a 300 KB per-page budget, so lazy-load anything heavy.

---

## W5-A: Field display system, table cells, record detail

**Owns:**
- a new `apps/web/src/features/fields/**`
- `features/record-page/**`
- cell rendering and editing in `features/views/{table-view,kanban-view,list-view,calendar-view,cell-edit}.tsx`
- additive components in `packages/ui`
- the API only if a batch title-lookup endpoint is missing

1. **One field system for every field type**, used everywhere a value is shown or edited: table cell, Kanban card, list row, record detail, side panel, quick create.
   - `FieldDisplay` and `FieldInput` per type: TEXT, NUMBER, NUMERIC, BOOLEAN, DATE, DATE_TIME, SELECT, MULTI_SELECT, RATING, CURRENCY, ADDRESS, EMAILS, PHONES, LINKS, FULL_NAME, ACTOR, RICH_TEXT, FILES, ARRAY, RAW_JSON, UUID, RELATION, MORPH_RELATION, FORMULA, DURATION, GEOLOCATION, POSITION, and the wave 4 extras.
   - Match Twenty's look: chips, avatars, coloured select tags, link and email chips, currency with code, and so on.
2. **Relations and actors resolve to titles.**
   - A RELATION shows a chip with the related record's label-identifier value (and avatar or icon), linking to that record.
   - `tenantMember` and owner fields show the member name and avatar. A programme shows its name.
   - ACTOR shows the name and source icon, never JSON.
   - Batch-resolve titles per page (one request per related object, cached in TanStack Query). Never N+1.
3. **Inline editing** in the table and the record detail, with a record picker for relations (search, create new), the same as Twenty's inline cell.
4. **Record show page and side-panel preview, rebuilt to Twenty's pattern:**
   - Header: avatar or icon, the record title (inline-editable), and created by / created at.
   - Fields card: icons plus labels, system fields hidden (id, programmeId unless multi-programme, position, deletedAt, created/updated actor fields as JSON), and empty fields shown as an editable placeholder.
   - Relation sections listing related records, with "add" and "detach".
   - Tabs: timeline, tasks, notes, files, emails, calendar, plus registered widgets, keeping S4 layouts and widgets working.
   - "Open full page" from the side panel.
5. **Table polish:** a first column with the record title chip (opens the side panel); column headers with field-type icons; an empty state with a "+ Add record" call to action.

## W5-B: Command menu, record creation, object and record actions

**Owns:**
- `apps/web/src/shell/{command-menu.tsx,command-menu-state.ts,registry/commands.ts,side-panel-host.tsx}`
- `features/views/{toolbar,object-index-page,view-switcher}.tsx`
- `features/record-page/record-header-actions.tsx` (shared with W5-A; you own only this file there)
- a new `features/actions/**`

1. **Create records.**
   - "+ Create" on every object index. Twenty's pattern: a new row at the top of the table, focused on the title cell, or in Kanban a new card in the column. "Create with form" opens a side-panel form (wire the existing unused `QuickCreatePanel`, or replace it).
   - `Ctrl/⌘+Enter` and the command "Create {object}".
   - The new record opens in the side panel.
2. **The "⋯" options menu** on the object index: Import, Export (view or selection), Deleted records (a trash view with restore and permanent delete), view settings (fields shown or hidden and their order), group by, compact mode, copy view link, and favourite the view.
3. **Selection action bar** when rows are selected: delete, restore, export selection, add to favourites, merge (S3 dedup merge, 2 or more records), run workflow (manual triggers), and assign owner. The same actions appear in the right-click context menu and the record header "⋯".
4. **Command menu parity:** inventory every command Twenty's command menu offers, under `command-menu` and `command-menu-item`. Add every one that Kasuwa lacks, including:
   - contextual record and selection commands
   - "Create {object}" for each object
   - navigate to every object, view, dashboard and settings page
   - search records, with recent records
   - ask AI
   - run workflow
   - toggle theme
   - keyboard-shortcut help
   - import and export, and "see deleted"
   
   Wave 4 modules (leads, tickets, quotes, inbox, and so on) also get their navigation and create commands. Keep the sidebar search input opening the menu.
5. Commands respect permission flags. Hide commands the user cannot run: read `/tenant` → `me.permissionFlags` and object permissions.

## W5-C: User settings (profile, experience, app preferences, accounts)

**Owns:**
- `features/settings/{profile,experience,preferences}/**` (new) and the matching `app/(app)/[tenant]/settings/*` routes
- `apps/web/src/lib/{format*,locale*,theme*}` and the theme and locale providers in `shell/app-shell.tsx` (additive)
- API: an additive user-preferences endpoint in `modules/security` or `modules/workspace` if one is missing

1. **Profile:** name (with flexible naming: multiple given names, no forced surname), avatar upload (S4 files), and email shown (change through a verified flow if the API supports it; otherwise add it). Change password (current plus new, with policy). Links to 2FA, passkeys, sessions and API keys where they already exist.
2. **Experience / appearance:** light, dark or system theme; UI scale or density if Twenty has it; language (en, fr, pcm, plus others with catalogs); date format, time format (12/24h), number format, time zone, and first day of week. **Applied app-wide** through the shared formatters, so every date, number and currency on every page follows the preference. Server-persisted per user, with tenant defaults as the fallback.
3. **App preferences / accounts / notifications:** everything in Twenty's user-level settings that Kasuwa lacks: per-user notification preferences, connected-account list entry points (emails and calendars already exist from S6, so link and polish them), and "lab" opt-in feature toggles if Twenty has them at user level.
4. **Settings navigation:** a settings sidebar grouped like Twenty's (User / Workspace / Other), listing every settings page, including the wave 4 module settings. W5-D adds its pages to the same registry, so define the registry API early and commit it.

## W5-D: Workspace settings (general, members, roles, data model, layout, AI, communication, and more)

**Owns:**
- `features/settings/{workspace,members,roles,security,ai,usage,audit,apps,general,layout,communication,domains,translations,privacy,lab,admin}/**` and `features/data-model/**`, plus their routes
- additive API changes in the owning modules

1. **Inventory first.** Make a table of every page under Twenty's settings (`pages/settings/**`, excluding community, documentation, developers, logic functions, and anything Enterprise-licensed), compared with Kasuwa, and put it at the top of your report.
2. **Then close every gap.** Expected:
   - **General:** workspace name and logo, subdomain and custom domain records, default locale, currency and time zone, delete workspace (with confirmation and owner only).
   - **Members:** invites, roles, deactivate, plus member detail.
   - **Roles:** polish to Twenty's role page layout (role detail with tabs for permissions, assignment and settings).
   - **Data model:** parity with Twenty's objects list and object detail: field list, field detail, relation and visual diagram if Twenty has one, and object settings.
   - **Layout:** page-layout and navigation settings.
   - **AI:** models, agents, skills, MCP.
   - **Communication:** sending domains, email settings, unsubscribe topics, unsubscribers.
   - **Security:** 2FA policy, sessions, IP allowlist, approved domains, plus SSO built from public SAML/OIDC docs only.
   - **Applications / marketplace.**
   - **Usage.**
   - **Translations.**
   - **Privacy / legal.**
   - **Lab:** workspace feature toggles.
   - **Admin panel:** instance admin with health, queue jobs, config variables (read-only) and feature flags, gated to a new instance-admin flag.
3. **Consistent page chrome:** breadcrumbs, a title, sections with descriptions, a save bar for dirty forms, and confirmation modals, as Twenty does.
4. Register every page in W5-C's settings registry. If it isn't merged yet, merge W5-C's branch when it lands, or code against its documented API.
