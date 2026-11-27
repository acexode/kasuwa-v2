# Wave 10: build the Relay-family redesign

Claude Design has finished Prompts 1–11 and 7b. The exports are unpacked as readable markup at `C:\dev\ideas\kasuwa-design-src\<family>\<page>\`. Each page folder has:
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
- **The design is the reference for layout, spacing, type and colour.** Use the sample data in the designs only as fixtures; never ship it.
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

## W10-C to W10-F
These run after W10-A and W10-B merge, two at a time. Each stream owns the `apps/web/src/features/**` folders for its screens and restyles them to its families, using the restyled components and shell. The orchestrator will add a detailed scope for each when it starts.
