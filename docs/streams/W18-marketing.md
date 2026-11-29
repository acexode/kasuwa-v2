# W18 — marketing pages (Relay family)

Source: `docs/design/Kasuwa  Marketing— Relay family system.html`. **Never open it** (5.5 MB). It is unpacked at `C:\dev\ideas\kasuwa-design-src\marketing\`.

There are two kinds of screens:
- **Full pages** (with the app frame). These are the screens to match exactly.
- **Detail states** (no frame). These are close-ups of states inside those pages, e.g. live counts, dark mode, consent and cost, results. Build them as the corresponding states of the full pages, and match them exactly too.

| Stream | Full pages | Detail states |
|---|---|---|
| W18-A | 000_885d2f2b Segments · 001_3c53e8ca Segment builder · 002_72ef96e5 Journeys · 003_e96097f0 Journey builder · 004_dd94e304 Broadcasts · 005_6e3f8056 Broadcast composer | 000_433ede5e Segment builder · 001_286e1785 Journey edit · 002_c14221f4 Journey live counts · 003_f5473ace Journey live dark · 004_dd1bf5b9 Composer consent and cost · 005_efaf922e Broadcast results |
| W18-B | 006_22fe44b6 Sequences · 007_e780800d Sequence · 008_7981d56b Forms · 009_c363d6d7 Form builder · 010_8e496393 Events · 011_2af2c844 Event | 006_5ba4b06f Form builder live preview |
| W18-C | 012_cf4e625a A/B tests · 013_ee4ed7f7 A/B test · 014_b95229a8 Attribution · 015_dcaa3e40 Campaign influence | 007_e2219328 A/B test result · 008_94bed781 Attribution by channel and campaign |

## Existing code
The pages already exist under `apps/web/src/features/marketing/`, `campaigns/` and `forms/`, with the API in `apps/api/src/modules/marketing`, `campaigns`, `segments` and `forms`. Rebuild them in place, keeping their routes and behaviour.

## Method and bar
The same as W13 (`docs/streams/W13-relay-six-screens.md`):
- **Match exactly:** colour, font, spacing, icons and copy. Reuse the Relay kits (`relay/relay-ui.tsx`, `relay/detail-ui.tsx`), the ui `Sheet`, Select and DatePicker, and the TipTap editor pattern.
- **Screenshot loop:** render the design with `scripts/screenshot.mjs --design <folder> --inject C:\dev\ideas\kasuwa-wt\w13a-scratch\fontinject.js` and compare it with the app.
- **Data:** wire everything to real data, with honest empty states.
- **Consent:** marketing sends must respect consent and DND. The consent and cost screen shows who is excluded and why.
- **Languages and layouts:** i18n in en, fr and pcm; dark mode; phone width.
- **Scope:** not a financial app, so no NIN/BVN.
