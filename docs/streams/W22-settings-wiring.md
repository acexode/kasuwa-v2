# W22 — every Settings control must actually work

The user found that Settings → You → App preferences saves choices that nothing in the app reads (e.g. "Records open in: Side panel / Full page / Split view" — lists always open the side panel; the ⌘-click new-tab switch does nothing; start page, default deals/inbox view, click-to-call, open caller's record, confirm-before-template/bulk are unused). The request: **make sure all settings, on every Settings page, are working.**

## Method (per page you own)
1. List every control on the page (switch, select, radio, input, list editor, button).
2. Trace where its value is stored (web `lib/preferences.tsx`, a settings API, a table column) and **find the code that reads it at run time** (grep the key in `apps/web/src` and `apps/api/src`, excluding the settings page itself, tests and the type/contract files).
3. Classify: **working** (read and acted on), **dead** (saved, nothing reads it), **fake** (looks interactive but saves nothing), **broken** (errors or doesn't persist).
4. Fix every dead/fake/broken control by wiring the behaviour end to end (web and/or API), with tests proving the effect (not just the save).
5. Only if wiring would need a whole new subsystem (e.g. a payment provider, SMS sending to a provider we don't have, SSO), do NOT leave a control that silently does nothing: disable it and show the existing "not available yet" pattern used elsewhere in Settings, and list it in your report.
6. Verify in the browser against your own API/web ports (see below) for the main ones, then kill the servers.

## Ownership (to avoid conflicts)
- **W22-A:** the **You** group (Profile, Experience, Notifications, Connected accounts, Security, API keys, App preferences) plus `apps/web/src/lib/preferences.tsx` and every place in the app that should honour a personal preference (record lists/open behaviour, start page, default views, click-to-call, confirmations, density, accessibility switches, date/number formats, time zone, quiet hours).
- **W22-B:** **Workspace**, **Data**, **Channels** groups.
- **W22-C:** **Layouts and portals**, **AI**, **Integrations**, **Compliance and privacy** groups.

The Settings page list is in `apps/web/src/features/settings/nav/pages.ts` and each feature's `register.ts`. If a fix needs a file another stream owns, keep the change minimal and additive and mention it in the report. Message files (`apps/web/messages/*/*.json`): add keys only; never reorder or rewrite others' keys.

## Report
Final message: a table per page — control → status before → what you did (wired / disabled-not-available / already working) → files; tests run; open questions.
