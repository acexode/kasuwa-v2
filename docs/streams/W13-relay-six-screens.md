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

## W13-C: payout figures and forecast lock (approved 2026-11-29, runs after W13-B)
1. **Provider fees and settlement account.**
   - Each payment provider connection gets its fee terms, and each payment stores the fee the provider charged. Take the fee from the provider's webhook or settlement report when it supplies one; otherwise calculate it from the configured terms.
   - Admins set the settlement bank account (bank name and the last 4 digits only, never full account details) and the payout schedule in Settings → Payments.
   - The Payments screen's Next payout card then shows what the design shows: gross, provider fees, net "To <Bank> ••1234" and the arrival time. The page subtitle reads "… settles to <Bank> ••1234 daily at 06:00".
   - Refunds and their fees are included.
2. **Forecast lock date.**
   - Each forecast period has a submission lock (default: the period's configured weekday and time; admins set it in Settings → Forecasting).
   - After the lock, rep submissions and adjustments for that period are rejected by the API, unless a manager reopens the period. Every reopen is audited.
   - The Forecast subtitle shows "locks Fri 4 Dec, 17:00", or "locked" once past it.
   - Reps who haven't submitted get a reminder notification before the lock, and the Forecast screen shows "Reminder sent today" as in the design.
