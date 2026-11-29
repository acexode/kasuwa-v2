# W13 — six redesigned working screens (Relay family)

Source: `docs/design/Kasuwa  Ticket-Knowldgebase-Survey— Relay family system.html`. **Never open that file** (3 MB). It is unpacked at `C:\dev\ideas\kasuwa-design-src\tickets-kb-survey\`, one folder per screen:

| Folder | Screen | Stream |
|---|---|---|
| 000_ebf660af | Redesign notes (read first: the before/now intent of every screen) | both |
| 001_e56dd4d1 | Payments · redesigned | W13-A |
| 002_e27e2342 | Payments · match a payment (side panel) | W13-A |
| 003_b0258506 | Product catalogue · redesigned | W13-A |
| 004_8e3db9ed | Product catalogue · new product (side panel) | W13-A |
| 005_af445193 | Forecast · redesigned | W13-A |
| 006_cfc069f9 | Tickets · redesigned | W13-B |
| 007_bbfd45d2 | Knowledge base · redesigned | W13-B |
| 008_f86aaa52 | Surveys · CSAT results · redesigned | W13-B |

Each folder's `_template_markup.html` holds the screen's markup and inline styles. Render it with `node scripts/screenshot.mjs --design <folder> --width 1440 --height 900 --out <png>` and compare it with `--app /demo-workspace/<route>`, using the same width and both themes.

## The bar: match the design exactly
- **Layout and size:** layout, spacing, sizes, radii, borders, font sizes and weights, colours, icons, copy, column order and the empty, hover and selected states.
- **Colours:** every hex value maps to an existing token in `packages/ui/scripts/gen-tokens.py`. Add a token only if none matches, and record it in the report.
- **Icons:** design-drawn icons go into `packages/ui/scripts/icons.manifest.json`, then run `node scripts/gen-icons.mjs`.
- **Frame:** reuse the shared app frame, page header, filter bar, tables (DataGrid), chips, side panel (Sheet) and Select / DatePicker from `packages/ui`. Don't rebuild them.
- **Data:** wire every figure to real data. If the design shows something the API lacks, add the API, keeping tenant_id and RLS. If it truly cannot be built, show an honest empty state and list it in the report.
- **Not a financial app:** no NIN/BVN. Payment-provider keys and webhooks move to Settings → Payments, admins only, as the notes say.
- **Every page:** i18n in en, fr and pcm; dark mode; it works at phone width.

## W13-A: Payments, Match a payment, Product catalogue, New product, Forecast
## W13-B: Tickets, Knowledge base, Surveys/CSAT
