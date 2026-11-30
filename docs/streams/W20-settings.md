# W20 — Settings pages (Relay family), four design files (added 2026-11-29)

Never open the multi-MB `docs/design/*.html` files. The sources are prepared under `C:\dev\ideas\kasuwa-design-src\`:

| Stream | Design | Unpacked | Screens |
|---|---|---|---|
| W20-A You | `Kasuwa Settings-You — Relay family system.html` | `settings-you\` (bundle, one folder per screen) | 000 Settings index · 001 Profile · 002 Experience · 003 Notifications · 004 Connected accounts · 005 Security · 006 API keys + new key drawer · 007 App preferences |
| W20-B Workspace | `Kasuwa Settings-Workspace— Relay family system.html` | `settings-workspace\` (its 000–007 repeat the You screens; use `settings-you` for those) | 008 General · 009 Members · 010 Teams · 011 Roles and permissions · 012 Security policy · 013 Usage and billing · 014 Sandboxes · 015 Approvals · 016 Community · 017 Lab |
| W20-C Data | `Kasuwa Settings-Data-Model — Relay family system.html` | `settings-data-model\settings-data.html` (plain HTML, all screens stacked on one long page) | Data model · Deals object with the new field drawer · Data model diagram · Pipelines · Blueprints · Lead assignment · Forecasting · Translations |
| W20-D Channels | `Kasuwa Settings-Channel — Relay family system.html` | `settings-channel\settings-channels.html` (plain HTML, stacked) | Communication overview · Channels · Connect a channel · Email and sending domains · Email topics and suppression · Telephony · Routing and queues · Call outcomes |
| W20-E Layouts and portals | `kasuwa-settings-layouts.html` | `settings-layouts\settings-layouts.html` (stacked) | Navigation · Page layouts · Saved views · Portals · Booking pages |
| W20-F AI | `kasuwa-settings-ai.html` | `settings-ai\settings-ai.html` (stacked) | Models and data policy · Agents · Prompts · Tools · Skills · MCP (today the tabs of `/settings/ai`) |
| W20-G Integrations | `kasuwa-settings-integrations.html` | `settings-integrations\settings-integrations.html` (stacked) | Apps · Apps developer · Chat integrations · Webhooks · Functions · Partners deal registrations · Partners lead sharing and funds · Payments · Invoices · Marketing |
| W20-H Compliance and privacy | `kasuwa-settings-compliance.html` | `settings-compliance\settings-compliance.html` (stacked) | Consent and quiet hours · Do not disturb · Retention and legal holds · Encryption · Data-subject requests · Registers · Audit log · Legal and DPA |

W20-A (the shell, the index and the You pages) is merged on dev. Its shared pieces are for the other streams to reuse:
- `settings/chrome.tsx`: `SettingsPage` (with the `aside` column), `SettingsCard`, `SettingsBlock` and `SaveBar`.
- `settings/you-ui.tsx`: fields, `ToggleRow`, `AsideCard` and `AttentionBar`.
- `setSettingsAttention(id, on)`: sets the sidebar attention dots.

## Rendering
- **Bundle screens:** `node scripts/screenshot.mjs --design C:\dev\ideas\kasuwa-design-src\settings-you\<folder> --inject C:\dev\ideas\kasuwa-wt\w13a-scratch\fontinject.js --width 1440 --height 1040 --full`.
- **Stacked plain-HTML files:** render the file with `--full`, and crop or scroll to each screen. Every screen starts with its own app frame (left rail, settings sidebar). Use `--eval` to scroll a heading into view, or to hide the other screens.

## Ownership
- **Settings shell** (`apps/web/src/features/settings/nav/settings-shell.tsx`, the settings sidebar with group counts, `registry.ts`, `pages.ts`) and the **Settings index** (000):
  - W20-A owns them.
  - The other streams change only their own pages. If one needs a shell change, it puts it in its report.
- **Pages:** the existing pages live in `apps/web/src/features/settings/**` and the feature folders they import. Routes are listed in `features/settings/nav/pages.ts`. Rebuild each page in place, keeping its route and behaviour.
- Some pages already exist outside `pages.ts`: Lab, Translations, Communication overview and Legal are in `features/settings/workspace-pages.ts`, and Forecasting is in `features/forecasting/register.ts`. Rebuild these in place too.
- **New pages the designs show that don't exist yet** must be built, e.g. Email topics and suppression, Data model diagram, and any others you find. For each one:
  - register it in `pages.ts`;
  - wire it to real data, or to an honest empty state;
  - if a backend capability is missing, build the smallest real version, or show a clear "not available yet" state, and list it in your report.

## Bar
The same as W13/W18:
- Match the design exactly: colour tokens only, font, spacing, design-drawn icons through the icon manifest plus gen-icons, and copy.
- Reuse the Relay kits (`relay/relay-ui.tsx`, `detail-ui.tsx`) and the ui `Sheet`, Select and DatePicker.
- `cn` is plain clsx with no tailwind-merge: never layer conflicting classes.
- Real data, i18n in en, fr and pcm, dark mode and phone width.
- Not a financial app: no NIN/BVN.
- Every new table has tenant_id and RLS. Every new route goes in the isolation routes.
- Tests for every page.

## Order
At most two build agents run at once on this machine. The order after W20-A is W20-B, C, D, E, F, G, H, running alongside W19-B.
