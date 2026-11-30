# Wave 10: build the Relay-family redesign

Claude Design has finished all prompts (1–18 and 7b). The exports are unpacked as readable markup at `C:\dev\ideas\kasuwa-design-src\<family>\<page>\`. Each page folder has:
- `_title.txt`: the page name;
- `_template_markup.html`: the page markup and CSS. **This is the design. Read it.**
- `_tplpage*.js`: the page logic or data, when there is any.

**Never open the original `docs/design/*.html` exports.** They are 1–15 MB and crash the editor.

Tokens already exist: `packages/ui/scripts/gen-tokens.py` produces `tokens.css` and `theme.css` from `docs/design/relay-kasuwa-tokens.json`. Map every colour, size and radius in the designs to these tokens. If a design uses a value with no token, add one to the JSON spec and regenerate. Never hard-code it.

| Family folder | Prompt | Stream |
|---|---|---|
| `kasuwa` (token sheet, density, motion, states, voice) | 1 | reference for all |
| `component`, `field-matrix` | 2 | W10-A |
| `app-shell`, `command-menu`, `ai-sitemap` | 3, 4 | W10-B |
| `today`, `record-index` | 5, 6 | W10-C |
| `record-page`, `ask-ai` | 7, 7b | W10-D |
| `conversations`, `service-desk` | 8, 9 | W10-E |
| `sales`, `marketing`, `at-a-glance-kasuwa` | 10, 11 | W10-F |

Prompts 12–18 (automation, insights, settings, onboarding, external surfaces, mobile, audit) are not designed yet. Do not restyle those areas beyond what shared components and the shell give them for free.

## Shared rules (all of CLAUDE.md applies)
- **Restyle, don't rebuild.** The behaviour, data flow, API calls and tests of existing features stay. Change the markup and styling to match the design. Where a design shows something the app doesn't do, build it only if it is UI-only and small. Otherwise list it as a gap in your report.
- **Match the design exactly.** The stakeholder checks screens against the designs, so "close enough" gets sent back. Copy each value from the markup: sizes, spacing, radii, font sizes and weights, colours (as tokens), borders, which elements exist and their order. Before you mark a screen done, compare it against `_template_markup.html` element by element.
  - **Don't add anything the design doesn't show.** One example: the sidebar search once had two bright "Ctrl" and "K" keys where the design shows one quiet "⌘K" chip.
  - **Icons:** use the Kasuwa icon set in `@kasuwa/ui` (W10-I), which is drawn from the designs. Never substitute a lucide icon where the design shows its own.
  - Use the sample data in the designs only as fixtures. Never ship it.
- **Verify by screenshot. This is mandatory.** `node scripts/screenshot.mjs` renders a design page (`--design <page folder>`) or an app page that is signed in as the demo user (`--app demo-workspace/<path>`; options `--theme dark`, `--density compact`, `--width 390` for mobile, `--full`). Put the PNGs in your scratch folder and read them.
  - For every screen you build, take the design shot and the app shot at the same size, then fix every difference you can see. Repeat until they match, except where real data differs.
  - Your report must list each screen with both PNG paths.
  - The demo workspace has realistic sample data (`npm run seed:demo`, idempotent). Object index paths take the **singular** apiName: `demo-workspace/objects/opportunity`, not `opportunities`.
  - The app is served by the orchestrator's dev server at `http://127.0.0.1:3100` from `dev`. To see your branch, run your own `next dev` on your stream port (W10-E 3105, W10-F 3106, and so on) with `NODE_OPTIONS=--max-old-space-size=3072`, pass `--base http://127.0.0.1:31xx`, and kill it when done. Run one dev server at a time.
- **Keep existing features.** "Add nothing" means no new UI the design lacks. It does **not** mean removing working features. If the design leaves out an existing control (for example inbox search, bulk select, filters), keep it in the design's visual language, in the place the design's patterns suggest, such as a "/" search or a "⋯" menu, and list it in your report.
- **Licence:** read Twenty (`../twenty`) only for behaviour. Never open a file whose first line contains `@license Enterprise`.
- **Web:** use `@kasuwa/ui` components and tokens only. Every new string goes through i18n in `en`, `fr` and `pcm`. Light and dark must both work. Respect `data-density`. Each page stays under 300 KB.
- **Tests:** update the component tests the restyle breaks, and test the new behaviour.
- **Machine limits (strict: the editor crashes when memory runs out):**
  - Use vitest in run mode with `--maxWorkers=2`.
  - Never run the API and web suites at the same time.
  - Set `NODE_OPTIONS=--max-old-space-size=3072` for builds and tests.
  - Don't start long-lived dev servers. If you must start one for a screenshot, use your stream's port and kill it straight after.
  - Before you report, kill every process tree you started (`taskkill /T /F /PID <pid>`).
  - Commit often.
- **Before you report:** `npm run typecheck`, `npm run lint` and `npm test` must pass for each workspace you touched. Report what you built, the gaps, your decisions, and the test summary lines.

---

## W10-A: Component library (Prompt 2) and the third density
**Owns:**
- `packages/ui/**`, including the token spec `docs/design/relay-kasuwa-tokens.json` and the generator
- `apps/web/src/lib/preferences.tsx`
- `apps/web/src/features/settings/experience/**`
- the preference validation in the API, if it is there

1. **Restyle every `@kasuwa/ui` component** to the `component` family (Actions, Inputs, Record chip and data display, Overlays, Feedback, Navigation, Table primitives) in both themes. Follow `007_*` (usage notes) exactly. Keep each component's public props backward-compatible. If a component needs a new variant, add it; don't rename existing ones.
2. **Field display and edit:** make every field type's display and edit rendering match `field-matrix`. These renderers may live in `apps/web/src/features/fields/**`. If they do, you may restyle them, but don't change their logic.
3. **Third density option:**
   - The stored preference becomes `'compact' | 'default' | 'comfortable'`, mapping to `data-density` one to one. Comfortable rows are 48px, per the `kasuwa` density page.
   - Existing users have `'comfortable'` stored, which today means the token `default`. Migrate it so nobody's view changes: on read, treat the old stored `'comfortable'` as `'default'`, behind a one-off flag or version so a user can still choose the new comfortable. If the API stores preferences, do the migration there and add a test.
   - Experience settings offers all three options, with a live preview row.
   - Add i18n for all three in en, fr and pcm.
4. **Storybook-free check:** a test page or test that renders each component in both themes is enough. Do not add Storybook.

## W10-B: App shell, navigation and command menu (Prompts 3 and 4)
**Owns:**
- `apps/web/src/shell/**`
- `apps/web/src/navigation/**`
- the route map, if the sitemap requires route changes. List those first in your report, and don't move routes without redirects.

Build the following to match `app-shell`, `command-menu` and `ai-sitemap`:
1. The obsidian rail: grouped hubs, counts, collapsed rail, programme switcher, agent-state menu, user menu with theme, density and language.
2. The topbar.
3. The offline banner.
4. The mobile bottom nav and the More sheet.
5. The command menu, in all its states: empty, search, record, selection, nested, Ask AI handoff, commands.
6. The shortcuts overlay and the first-time tip.

Follow `014_*` (shell interaction specs). Wire the programme switcher and agent state to whatever exists today. If the backing data doesn't exist, show the control and report the gap.

## W10-C: Today and the record index (Prompts 5 and 6)
**Owns:**
- `apps/web/src/features/home/**` (Today)
- `features/views/**`
- the index (list) parts of `features/objects/**`
- `features/import/**`, but only where the record-index designs show it
- the index route files under `app/**/objects/[object]/` (not `[id]`)

1. **Today**, matching the `today` family:
   - the role-aware layouts for Tunde, Chidinma's shift, Musa (light and dark) and Mama Ada;
   - the first run;
   - mobile;
   - the "interaction and headline spec" page.
   Use the data Today already has. Report any widget whose data doesn't exist.
2. **Record index**, matching `record-index`:
   - the table in light, and in dark at compact density;
   - the filter, the view builder and the selection bar;
   - create;
   - grouped rows and Kanban;
   - trash, empty and no-results states;
   - the mobile list.
3. **Density in the table:** the record table must follow density. `table-view.tsx` hard-codes `rowHeight={26|32}`; use `--k-row-h` instead.

## W10-D: Record page, side panel and Ask AI (Prompts 7 and 7b)
**Owns:**
- `apps/web/src/features/record-page/**`
- `features/activities/**` (timeline, tasks, notes, files, emails, calendar)
- `features/ai/**`
- `apps/web/src/shell/side-panel-host.tsx`
- the record show route files under `app/**/objects/[object]/[id]/`

1. **Record page**, matching `record-page`:
   - the Contact, Opportunity and Ticket (with conversation) layouts, plus Opportunity in dark;
   - the facts column;
   - the activity tabs;
   - the composer modes;
   - a note linked to four records, with the "Linked to" and "Also on" chips;
   - the record states and loading;
   - mobile;
   - every remaining page in the family.
2. **Side panel:** the overlay and docked modes, matching the side-panel pages.
3. **Ask AI**, matching `ask-ai`:
   - the entry point;
   - the empty index state;
   - Apply filter, in light and dark;
   - the account summary plus create-task flow;
   - no provider (admin view);
   - the states page;
   - the overlay at 1024px;
   - the full `/ai` page.
   The panel docks at 420px. The gaps W9-B left belong to you: the context meter, collapsible tool steps and the docked panel. Keep the existing AI API calls.

## W10-D2: Record page to the design (follow-up)
W10-D shipped:
- the Ask AI restyle;
- collapsible tool steps;
- the context meter;
- the 420px docked `ai.chat` panel;
- a light restyle of the record page.

It did not rebuild the record page itself. W10-D2 does that.

**Owns:** the same areas as W10-D:
- `features/record-page/**`
- `features/activities/**`
- `features/ai/**`
- `shell/side-panel-host.tsx`
- the `[id]` route files

**Approach: keep the layout engine.** Record pages are layout-driven: admins can customise the tabs and widgets. Build the design as the **default layout**, out of layout widgets, so customisation keeps working:
- a "Facts" widget for the left column, about 320px wide, with named collapsible sections (About, Contact, Commercial, System) whose order the admin sets;
- the activity area on the right, with its tabs.

Existing customised layouts must still render.

1. **Facts column.** Match `record-page` exactly:
   - label-above-value rows, or label-left rows at compact density;
   - an "Add …" prompt for empty fields, shown on hover;
   - system fields hidden, and created/updated humanised (for example "Created by Musa Bello via import · 3 Nov");
   - relations shown as record chips, edited with the relation picker;
   - read-only and restricted-field tooltips.
2. **Activity tabs:** Timeline, Tasks, Notes, Files (including the drag-over state), Emails and Calendar, matching the designs. Include their empty states.
3. **Composer modes bar:** Note, WhatsApp, Email, SMS, Log call and Task. Each mode posts through the endpoint that already exists. If a channel has no send endpoint from the record page, show it disabled with a reason, and report it.
4. **Many-to-many chips:** a note or task linked to several records shows "Linked to" chips. On another record it shows "Also on …". The data comes from the existing `note_target` and `task_target` links.
5. **Variants and states:**
   - Contact, Opportunity (in light and dark), and Ticket with its conversation;
   - the record states page (deleted, merged, restricted);
   - loading skeleton;
   - mobile.
   The deleted banner from W10-D assumes `GET /records/:object/:id?withDeleted=true` returns `deletedAt`. Verify this, and fix it if it doesn't.
6. **Side panel:** restyle the record preview's overlay and docked modes to the side-panel pages. Docking follows the `ai.chat` pattern in `side-panel-host.tsx`.
7. **Ask AI leftovers:**
   - the "Looking at" chip style;
   - the create-task "Nothing is saved yet" confirmation card;
   - the "Ask your admin" button for non-admins and the credits usage bar with its reset date, if the `/ai/status` data allows it;
   - the new-chat button in the panel header;
   - Esc stops generation.

## W10-I: The Kasuwa icon set, taken from the designs
The designs draw their own icons as inline `<svg>` elements: 212 distinct ones across the families, mostly 24×24 stroke icons. The app uses lucide in about 100 files, so its icons don't match.

**Owns:**
- `packages/ui/src/icons/**` (new) and `packages/ui/src/components/icon-map.ts`;
- the icon imports in every file, but only the import lines and the icon element. Don't change layout or logic.

**Exception:** `features/record-page/**`, `features/activities/**`, `features/ai/**` and `shell/side-panel-host.tsx` belong to W10-D2 while it runs. Leave them alone and list their swaps in your report.

1. **Extract** every distinct design SVG from `C:\dev\ideas\kasuwa-design-src\**\_template_markup.html` with a script.
   - Name each one from its context: the label next to it, its `aria-label`, or the nav item or button text.
   - Where the same meaning is drawn two ways, choose the most-used drawing.
   - Write a contact sheet, a generated HTML grid of icon, name and source page, to the scratchpad. Use it to check the names.
2. **Build `packages/ui/src/icons/`.** Each icon is a React component with the props `size` (default 16), `strokeWidth`, `className`, `aria-hidden` and `aria-label`. It keeps the design's viewBox, stroke width and linecaps, and uses `currentColor`. Generate the components from the extracted SVGs with a script kept in `packages/ui/scripts/`, so new designs (Prompts 12–18) can be added later.
3. **Icon map.** `ICON_MAP` and `getIcon` return the Kasuwa icons. Keep every existing name, because object and nav metadata store these names. Point each name at the design icon that means the same thing.
4. **Replace lucide app-wide.** Swap every lucide icon that has a design counterpart. Where the design has no counterpart, keep lucide and list it in your report.
5. **Nav icons.** Each sidebar item must show the exact icon that `app-shell` shows for it. For example, Accounts is the building drawn `M4 21V5l8-3 8 3v16M9 21v-5h6v5`. Check every item in the Chidinma, Tunde and Emeka shells.
6. **Tests.** Every `ICON_MAP` name resolves. A snapshot test checks that the nav items use the design paths.

## W10-N: Sidebar contents to the sitemap, and one unique icon per item
The user reviewed the rail and found two problems:
- several items fall back to the same default "file" icon;
- the rail lists all of the roughly 80 active objects, including internal link and line tables such as Note targets, Quote lines and Timeline activities.

The rule from the user: **every sidebar item has its own icon, and no two items share one.**

**Owns:**
- `apps/web/src/navigation/**`;
- the nav object list in `apps/web/src/shell/app-shell.tsx`;
- the `icon:` values in `features/*/register.ts`;
- `packages/ui/src/icons/**` and `packages/ui/scripts/icons.manifest.json`, plus the icon generator.

1. **Rail contents follow `ai-sitemap` exactly.**
   - Sitemap page 000 sets the always-on items, each hub's items in order, the Records group and the bottom group.
   - Page 001 is the route map. Use it for which old route each item opens.
   - Hubs link to the **existing** routes. Do not move routes; the `/:ws/:prog/` URL change is a later piece of work.
2. **Records group: user-facing objects that are not already in a hub, by permission.**
   - Never show internal objects: link and join tables (`*_target`, Opportunity competitors, splits, team, contact roles), line tables (`* lines`, PO lines, price book entries), timeline activities, attachments, messages, pipeline stages, and rule or config objects that have a settings page.
   - Per the sitemap, Notes has no nav entry.
   - Keep the hidden list in one place with a comment, and cover it with a test.
   - Custom objects always appear, unless an admin placed them in a hub.
3. **No duplicates.** A feature page and an object for the same thing (Invoices, Quotes, Payments, Territories, Conversations, Tickets) appear once, where the sitemap puts them.
4. **Unique icons.**
   - Every visible rail item, across every role's hubs plus the Records group for the seeded objects, gets a distinct icon, and none is the fallback.
   - Use the design's icon wherever the designs show one for that item.
   - Where the designs have none, draw a new icon **in the same style**: 24×24 viewBox, the design's stroke width (mostly 1.8), round caps and joins, simple geometry consistent with the set. Add it to the manifest marked `"source": "kasuwa-extension"`, regenerate, and list it in your report.
   - Produce a contact sheet (PNG and HTML) of every rail item with its icon, so the user can review them.
5. **Tests.**
   - Every rail item resolves to an icon that is not the fallback.
   - All rail icons are pairwise distinct.
   - The hidden objects never appear.
   - The hub items match the sitemap's order.

## Remaining families (Prompts 12–18 arrived 27 Nov)
New folders in `kasuwa-design-src`:
- `automation-ai` (12)
- `analytics-qa` (13, including the light and dark chart colour tokens)
- `settings` (14)
- `onboarding` (15)
- `customer-facing` (16)
- `mobile` (17)
- `patterns` (18: loading, empty, error, offline, undo, inline edit, drag, selection, notifications, real-time, permissions, a11y and the motion catalogue)

`patterns` applies to every stream. Read it before you build any state.

| Stream | Families | Owns (web features) |
|---|---|---|
| W10-E | `conversations`, `service-desk` | `inbox`, `channels`, `telephony` (call mode and wrap-up UI only), `service`, `knowledge`, `surveys`, plus the SLA policy and business-hours settings pages |
| W10-F | `sales`, `marketing` | `sales`, `quotes`, `invoices`, `payments`, `forecasting`, `esign` (internal side), `marketing`, `segments`, `sequences`, `forms`, `campaigns` (marketing parts) |
| W10-G | `automation-ai`, `analytics-qa` | `workflows`, `chatbots`, `ai` (assistant-over-record only), `dashboards`, `insights`, `wallboards`, `qa`, `gamification`. Chart colours come from the chart token page: add them to the token spec for both themes. |
| W10-H | `settings`, `onboarding` | `settings/**` (except the SLA and business-hours pages), `settings-accounts`, `data-model`, sign-in, workspace creation and invite routes, `import` (CSV mapping) |
| W10-J | `customer-facing`, `mobile` | `portal`, `partners` (portal), booking, e-sign signer, surveys (public), unsubscribe, the webchat widget app, and the mobile/PWA layouts |
| W10-K | `patterns` audit | Runs last. It checks every screen against `patterns` and the motion catalogue, and fixes the gaps. |

### W10-E: Conversations and Service desk
Match every page in `conversations` and `service-desk`:
- **Conversations:** WhatsApp open; outside the 24-hour window; internal note with AI suggestions; USSD trail with the SMS counter; offline; the supervisor Team tab; call mode mid-script (light and dark); and call wrap-up.
- **Service desk:**
  - tickets breaching soon;
  - My open tickets (dark, compact);
  - the ticket record with its SLA band, macros and linking;
  - the knowledge base list and article editor;
  - survey results;
  - the SLA policy editor and the business-hours calendar.

Rename the pinned rail item's label to "Conversations" (W10-N has already done this through a rail override, so check before you change it).

Call mode is UI only. Telephony events come through the existing telephony module, and the dialler itself is out of scope.

### W10-F2: the rest of Sales and Marketing
W10-F built the chart tokens, the pipeline board, payments, the forecast and the marketing page frame. W10-Q is now polishing the pipeline, payments and forecast pages, so leave those three alone. W10-F2 builds the remaining pages:
- **Sales:**
  - quote builder (edit view, and preview beside the editor);
  - quote PDF (QT-0431);
  - e-sign signer on mobile (the internal and record side here; the public signer page is W10-J's);
  - invoice record with payment link;
  - mobile send-a-quote.
- **Marketing:**
  - the full segment builder (reachability by channel, sample contacts, used by);
  - journey edit and live counts, in light and dark;
  - broadcast composer with consent and cost;
  - broadcast results;
  - form builder with live preview;
  - A/B test result;
  - attribution by channel and campaign.

Use the chart tokens (`--k-chart-*`, `--k-seq-*`, `--k-div-*`).

**Owns:** `features/{quotes,invoices,esign,segments,sequences,forms,campaigns,marketing}/**`, excluding `features/marketing/chrome.tsx` unless a design needs a change there.

### W10-F to W10-K
The orchestrator will add any extra detail when each one starts. Until then, the table above sets their scope.
