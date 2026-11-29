# W12 — product decisions from the Relay rebuild review (2026-11-29)

The user approved four things the rebuilt design shows but the app could not do. Design source for all of it: the unpacked Relay rebuild at `C:\dev\ideas\kasuwa-design-src\rebuilt-1\` (001–003 Home, 004–005 Contact 360, 009–012 Deals). Never open the multi-MB `docs/design/*.html` files.

## W12-A (one agent)

1. **Rename Opportunities → Deals everywhere a person reads it.**
   - Object labels: "Deal" / "Deals" in `apps/api/src/core/metadata/standard-objects.ts`, plus related labels such as "Opportunity product" → "Deal product" and relation labels "Opportunity" → "Deal".
   - A migration that renames the stored labels for existing tenants, but only where a tenant still has the default label. Never overwrite a label an admin changed.
   - All UI strings in `apps/web/messages/{en,fr,pcm}`: fr "Affaire(s)", pcm "Deal(s)". Also hard-coded copy, emails, PDFs, reports, the command menu, API docs summaries and error messages.
   - **Keep** the API name `opportunity`, table names, URLs (`/objects/opportunity`), permission keys and field API names (`opportunityId`). Renaming those would break integrations and stored views. If something truly cannot be renamed without touching an identifier, list it in the report.
2. **Required fields per pipeline stage, enforced by the API.**
   - Admins pick, per stage, which deal fields must be filled before a deal may enter that stage.
   - Any write path that moves `stage` (REST, GraphQL, bulk update, import, kanban move, workflow action) must reject a move with missing fields. Use the shared API envelope error, listing the missing field API names.
   - The web stage-gate panel (`apps/web/src/features/views/stage-gate-panel.tsx`, "complete to move", design 012) reads the requirements from the API and shows the server's error when it rejects. Add a settings UI on the pipeline/stage settings page.
   - Moving backwards or to Lost is never blocked.
3. **Home period and currency switches drive the figures.**
   - The Today / 7 days / 30 days / Quarter and ₦ NGN / $ USD controls on Home (`apps/web/src/features/home/`) must change every money and count figure on the rep and manager Homes: deals, forecast against quota, leaderboard, pipeline.
   - Add whatever date-range and currency parameters the API endpoints need.
   - Convert currency with the existing stored FX rates. Where no rate exists, show the existing "no rate" state, not a wrong number.
   - Persist the choice per user (the existing view/preference store, or local storage if none fits).

## W12-B (one agent, after W12-A merges)

Contact 360 (`apps/web/src/features/record-page/`, design 004–005). Build what is missing, reusing existing API modules where they exist (`consent`, `payments`, `ai`, `notifications`, ...):

- **Follow / Unfollow** on any record. Followers get notifications for activity on it.
- **Send payment link** from the header actions, using the existing payments module.
- **AI summary card** and **sentiment**. Use the existing AI module and provider abstraction, and show a clear empty or disabled state when no AI provider is configured.
- **Consent history card**: channel opt-ins and opt-outs over time, from the consent module.
- **Header chips**: VIP tag, "Customer since", DND, WhatsApp opt-in and language, where data exists.
- Call recordings in the timeline, if the calls data carries a recording URL.
- **"N of M in <view>"** in the record navigation: the saved view the person came from.
- No NIN/BVN or identity block (not a financial app).
