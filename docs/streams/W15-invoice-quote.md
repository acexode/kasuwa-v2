# W15 — invoices and quotes (Relay family)

## Source
- Design file: `docs/design/Kasuwa Invoice & Quote — Relay family system.html`. **Never open it.**
- Unpacked copy: `C:\dev\ideas\kasuwa-design-src\invoice-quote\`, one folder per screen:

| Folder | Screen |
|---|---|
| 000_fdb14c5b | Invoices · index |
| 001_a779744d | Invoice · INV-00006 (detail) |
| 002_b318f259 | Quotes · index |
| 003_ff9ac164 | Quote · Q-00008 accepted (detail) |

## Where the pages live
The existing pages are `apps/web/src/features/quotes/` and the invoices pages under billing-docs. The API is `apps/api/src/modules/quotes` and `billing-docs`. Rebuild the pages in place and keep:
- the quote wizard and quote PDF (`quote-document.tsx`);
- payment links;
- e-sign;
- the existing routes.

## Payments links
Payments, matching and the payout settings from W13-A/C are on dev. The invoice page links to them:
- payments received;
- part payments;
- "match a payment".

## How the screens are built and checked
The bar and the working method are the same as in W13 (`docs/streams/W13-relay-six-screens.md`):
- **Match the design exactly:** layout, spacing, type, colour tokens, design-drawn icons and copy.
- **Reuse:** the Relay kit `apps/web/src/features/relay/relay-ui.tsx` and the ui `Sheet`.
- **Compare screenshots:** render the design and the app with `scripts/screenshot.mjs --design <folder> --inject <inter loader>` and `--app <route>`, then compare in light, dark and phone width.
- **Data:** real data, with honest empty states.
- **i18n** in en, fr and pcm.
