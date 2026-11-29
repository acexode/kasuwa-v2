# W12-C — contact page to the Contact 360 design (approved 2026-11-29)

Design: `C:\dev\ideas\kasuwa-design-src\rebuilt-1\004_101fcbf5` (light) and `005_dfd9da8a` (dark). Never open the multi-MB `docs/design/*.html` files. W12-B added Follow, chips, payment link, AI summary, consent history, recordings and view position. This stream brings the rest of the page to the design exactly: layout, spacing, type, tokens, icons and copy. Keep all existing behaviour.

1. **Composer card.**
   - Match the design's tab strip: WhatsApp · SMS · Email · Note, with the "Window open · 23h 18m" pill on the right.
   - Other modes (Log call, Task) move to an overflow so nothing wraps.
   - Match the toolbar: attach, templates, payment, "Draft reply" and Send ⌘↵.
2. **Timeline.**
   - Filter chips with counts: All · Calls · WhatsApp · SMS · Email · Payments · Notes. They replace the double tab and chip rows.
   - "All times WAT" uses the workspace time zone.
   - Conversation threads: a WhatsApp conversation grouped into one entry with speaker lines and times.
   - A payment-received card: amount, Paid chip, method, bank and reference.
   - The internal note card in champagne, marked "Not visible to customer".
   - An AI call summary inside a call entry, when a transcript exists and AI is configured. Otherwise omit it.
   - "Load older activity" at the end.
3. **Right column.**
   - Only Deals, Tickets and Invoices, each with "View all", in the design's row format (amount right-aligned, SLA "3h left" chip on tickets).
   - Then the AI summary, "Next best action" and Consent history, in the design's order.
   - Empty relation sections are hidden, and a small "Show empty sections" link reveals them.
   - Never show raw phone numbers as the titles of call rows.
4. **Next best action card.**
   - One rule-based suggestion from real data, for example a promise made on a call or a reply owed while the WhatsApp window is open, or an overdue invoice.
   - It offers "Draft the message" and "Not now", and "Not now" is remembered per user and record.
   - If AI is configured it may phrase the suggestion. Never invent facts.
5. **Details column.**
   - The design's sections: Contact (mobile with carrier, work email, preferred channel, language), Addresses (with landmark and Primary chip), Commercial (lifetime value, payment terms, credit limit with lock icons for restricted fields) and System.
   - No Identity section (not a financial app: no NIN/BVN).
   - The "Layout · Contact, Sales" chip shows the active record layout.
6. **VIP becomes a field.**
   - Add a standard Yes/No field `vip` on person.
   - Migrate existing "VIP" tags to it, with a per-tenant backfill that sets app.tenant_id.
   - The header badge reads the field.
7. **Language becomes a field.**
   - Add a standard select `preferredLanguage` on person. It covers the workspace languages (en, fr, pcm, yo, ha, ig and others).
   - "Prefers <language>" uses the field, and falls back to the latest conversation's language when the field is empty.

Rules: the same bar as W18. Tokens only, design icons through the manifest, i18n in en, fr and pcm, dark mode, phone width. Every new table gets tenant_id and RLS, and every new route goes in the isolation routes. Tests for each item.
