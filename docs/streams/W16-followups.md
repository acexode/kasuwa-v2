# W16 — follow-ups approved 2026-11-29

All are additions to screens already built in W13–W15 and W14-A. Keep each screen's Relay design exactly as it is, and fill in the parts that were left as honest gaps.

1. **Call records: queue, carrier and wrap time.**
   - Add `queue`, `carrier` and `wrap_seconds` to call records.
   - Fill them from the dialler integration point. That means the existing telephony webhook/ingest that receives dialler call events, **not the dialler codebase (`../Dialler` stays untouched)**. If the dialler's payload doesn't carry a field, derive it:
     - carrier: from the Nigerian or Ghanaian number prefix table;
     - queue: from the routing queue that handled the call.
   - The Calls screen (`apps/web/src/features/telephony/calls-page.tsx`) then shows the real Queue column, "· MTN" under the caller, and "Talk m:ss · wrap m:ss" in Avg handle, as in the design `C:\dev\ideas\kasuwa-design-src\call-center\000_ef5dcab1`.
2. **Settings keeps a "Call scripts" shortcut** that opens `/scripts`. Make sure it is labelled and works.
3. **Automatic invoice reminders and a customer-facing invoice page.**
   - A per-workspace reminder schedule, with defaults:
     - before due (3 days, WhatsApp);
     - on the due date (email);
     - 7 days late (WhatsApp);
     - 14 days late (email).
   - The schedule is editable in Settings → Invoices. Each invoice has an on/off toggle, the Reminders card toggle in design 001.
   - Reminders are sent through the existing messaging and notifications channels by a scheduled job, and stop when the invoice is paid or voided.
   - A public invoice page, `/i/<token>`, styled like the public quote page. It shows the invoice, lets the customer pay through the payment link, and records views.
   - The invoice detail then shows:
     - "Viewed · Opened N times · last <date>";
     - "Sent on WhatsApp and email";
     - the Reminders card with sent, read and next items, as in `C:\dev\ideas\kasuwa-design-src\invoice-quote\001_a779744d`.
4. **PO number and payment terms on invoices and quotes.**
   - Fields: `poNumber` (text), and `paymentTerms` (net 7/14/30/60, due on receipt, or custom days).
   - They appear in the New invoice and New quote panels and in the detail sidebars as in the designs.
   - Due dates default from the terms. Show them on the PDF and on the public pages.
5. **Forecast reminders by WhatsApp and email for everyone.**
   - The lock reminder (`forecast-reminders.service.ts`) also sends WhatsApp and email by default. A member's notification preferences can still turn either off.
6. **Forecast "locked" banner.**
   - When a period is locked, the Forecast page shows a banner above the totals, with the champagne/attention style used elsewhere in Relay. The copy: "This forecast locked on Fri 4 Dec, 17:00. Ask a manager to reopen it to make changes." Managers also get a Reopen button in the banner.
