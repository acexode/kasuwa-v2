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

## W16-C: call centre follow-ups (approved 2026-11-29)
7. **One leaderboard.**
   - The new call-centre Leaderboard (`apps/web/src/features/gamification/call-centre-leaderboard-page.tsx`, design `C:\dev\ideas\kasuwa-design-src\call-center\007_be0943c8`) **replaces** the old sales gamification page, now at `/revenue/gamification/sales`. Remove that route; it redirects to the Leaderboard.
   - Bring the old page's useful parts into the new one so the result still looks premium and in the Relay family:
     - **Sales board:** the sales leaderboard becomes a "Sales" view on the same page (a segmented control or tab next to the period control). It uses the same table, rank movement and podium styling, with sales metrics such as won value, deals won and quota attainment.
     - **Targets:** a compact card in the side column, matching "Most improved" and "Could use support".
     - **Badges:** small badge chips on agent rows and in a "Recent badges" card.
   - No new visual language. Reuse the Relay kit and the design's card, table and chip styles.
   - The TV leaderboard follows the same views: `?board=sales` keeps working.
8. **TV wallboard uses per-queue service-level targets**, so its figures match the in-app wallboard exactly.
9. **Flagged calls with no evaluation yet appear in the QA review queue**, as "Not scored". Opening one starts an evaluation with the default scorecard.
10. **Automatic compliance flags from transcripts.**
    - Recommended approach:
      - For every call with a transcript, check the steps of the call script that ran.
      - Compliance and "read word for word" steps (e.g. the recording notice) are matched against the agent's lines with a normalised fuzzy match (≥ 0.8 token overlap, language-aware for the script's translations). A miss raises "notice not played".
      - An identity-check form or branch step with no matching agent question raises "ID check skipped".
    - Results are written to `qa_call_flag` with the evidence: the expected line and the closest line heard.
    - If an AI provider is configured, it may be used as a second opinion for borderline matches only. Never require it.
    - The check runs as a job after the transcript is stored, and can be backfilled for the last 30 days.
11. **WhatsApp notifications use an approved template.**
    - The member-facing WhatsApp notification channel (`NotificationWhatsappChannel` in `apps/api/src/wiring/ports.ts`, added in W16-A) sends through an approved template, so it is never blocked by the 24-hour window.
    - Use or extend the template support W16-B adds for invoice reminders: a generic "notification" template with a title, a body and a link.
12. **Settings asks members to add a phone number.**
    - If a member has WhatsApp notifications turned on (or the default is on for a type) but has no phone on their profile, show a prompt in Settings → Notifications and on their profile: "Add your phone number to get WhatsApp notifications". The prompt links to the phone field.
13. **Queue, network and wrap time on the call record page.**
    - Make `queue`, `carrier` and `wrapSeconds` read-only standard fields on the call object, so they show in the call record layout and the record detail view.
    - Writes still come only from the ingest path.
14. **TV leaderboard matches the reference exactly.**
    - Reference image (1920×1080, from the user): `C:\dev\ideas\kasuwa-design-src\call-center\tv-leaderboard\tv-leaderboard.png`.
    - Today's `/tv/[tenant]/leaderboard` (`call-centre-tv-page.tsx`) is a plain table. Rebuild it to the reference:
      - **Header:** a logo tile, "Demo Workspace · Call centre", "Leaderboard · November", the score-weights line, and a "Live 10:21" pill.
      - **Top 3:** three podium cards. Rank, initials disc, name and team, a big overall score, and a QA / CSAT / CALLS / ADHERENCE row. #1 has the jade border and tint.
      - **Ranks 4–10:** a table with rank movement (▲/▼ n, or —), initials discs, team, QA, CSAT, calls, an overall bar and the score.
      - **Right column "Team, this month":** calls handled, CSAT with its response count, service level against target, and Most improved.
      - **Footer:** "Top 10 of N agents · refreshes every 60 s" and "Coaching notes and the support list never show on TV".
    - Match the reference pixel for pixel at 1920×1080: type sizes, weights, spacing, colours (existing dark/rail tokens), radii and dividers. Compare with `scripts/screenshot.mjs --app /tv/demo-workspace/leaderboard --width 1920 --height 1080` against the image.
    - Adherence shows "—" until WFM supplies history, as on the in-app board.
    - The `?board=sales` view (item 7) uses the same layout with sales metrics.
15. **Send invoices automatically on issue (setting).**
    - Settings → Invoices gets "Send invoices to the customer when issued", off by default.
    - When it is on, issuing an invoice calls the same path as "Send to customer" (`POST /invoices/:id/send`) through WhatsApp and/or email, as configured. The Sent step then shows the channels.
16. **Submit WhatsApp templates to Meta from Kasuwa.**
    - The WhatsApp Business Management API supports creating templates: `POST /{whatsapp-business-account-id}/message_templates`, with name, language, category and components. Status comes back by webhook or GET.
    - Add a "Submit to Meta" action for PENDING or unsubmitted rows in Channels → Templates, and on the Settings → Invoices notice for `invoice_reminder`. It uses the connected WhatsApp account's credentials through the WhatsApp driver, then records Meta's id and status, and syncs approval status.
    - It is admin only and audited. If the account lacks the permission, show Meta's error.
17. **Email open tracking stays link-based (decided: no tracking pixel).**
    - Reason: pixels are blocked or pre-fetched by many mail apps (e.g. Apple Mail Privacy Protection marks every email "opened"), so the counts would be misleading. They also raise privacy concerns under NDPA/GDPR.
    - Keep "opened" meaning the customer opened the invoice link. Label it that way in the UI: "Opened the link", not "Read".
18. **Knowledge-base fixes from W17 (do these first).**
    - **Autosave must not flood version history.** Today every 2.5s draft autosave bumps the article version. Coalesce:
      - Autosaves by the same author within a 30-minute editing session update the current draft version in place.
      - A new version starts on submit for review, on publish, on restore, when a different author edits, or after 30 minutes idle.
      - Update the version-history card and tests.
    - **The public article image route** (`GET /api/v1/knowledge-images/:tenantId/:fileId`) must check that:
      - the file's `tenant_id` matches the path;
      - the article it is attached to is visible to Everyone and published.
      Images in "Agents only" or draft articles are served only through the authenticated files route.
    - **Workspace languages come from a tenant setting** (Settings → Languages or the general regional defaults), not the fixed EN/PCM/YO/HA list. The default stays those four.
