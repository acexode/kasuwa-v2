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

## Also in W15 (approved 2026-11-29)
1. **Ticket and knowledge-base detail pages, in the invoice/quote detail style.** There is no design for these. The user finds them "dry" (see the article editor: a bare title, a plain textarea showing raw markdown, and a lone Visibility select).
   - After building the invoice and quote detail pages (001, 003), restyle the **ticket detail** (`apps/web/src/features/service/ticket-workspace.tsx` and friends) and the **knowledge-base article page and editor** (`apps/web/src/features/knowledge/article-editor.tsx`) with the same family:
     - the same header card (breadcrumb, ID and status chip, labelled action buttons);
     - the same main card with its sections;
     - the same right-hand facts and activity cards, spacing, type and tokens.
   - The article editor gets:
     - a real rich-text or formatted-markdown editing surface, not raw `##`;
     - a facts card: status, collection, visibility, languages and translations, author, last updated, views, helpful %, linked tickets;
     - version history as a card.
   - The ticket page gets:
     - the requester and SLA facts card;
     - linked articles;
     - the timeline styled like the invoice activity.
   - Keep all existing behaviour (reply composer, macros, SLA, merge, submit for review, versions).
2. **Auto-link articles from replies.** When an agent's ticket reply contains a link to a knowledge-base article, create the `ticket_article_link` row automatically (idempotent), the same as the manual Link toggle.
3. **Answer-bot count definition is confirmed.** "Answered N conversations before they became tickets" counts customer-facing answer-bot answers only. No change; add a short tooltip that says so.
