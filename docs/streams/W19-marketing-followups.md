# W19 — marketing and QA follow-ups (approved 2026-11-29)

These are additions to screens already built in W18-A/B/C and W14-B/W16-C2. Keep each screen's Relay design exactly as it is, and fill in the parts that were left as honest gaps.

The user approved items 1–2 directly. For the others, the user said "go with your recommendation", so this file records the recommendation as the decision.

## W19-A: sending controls (one agent)

1. **Email A/B tests need the confidence bar.** The old email auto-pick (`AbTestService.decideDue`) currently picks the highest rate with no significance check.
   - Make it use the same test as the new engine (`ab-stats.ts`: one-sided two-proportion z-test against the test's 90/95/99% bar).
   - Below the bar, it does not auto-send. The test stays "Keep testing", or ends at its deadline with "No clear winner" and sends nothing more.
   - Update the w44 tests to match.
2. **Cost field on the event page.** Event 011 gets a "Cost" entry: venue, catering, ads and so on, as lines with an amount and a note.
   - Store the lines in `marketing_cost`, linked to the event.
   - Attribution and Campaign influence pick them up.
3. **Frequency cap.**
   - A workspace setting in Settings → Marketing: at most N marketing messages per person per rolling 7 days, default 3. It counts across broadcasts, journeys and sequences. Transactional messages (invoices, reminders, tickets) don't count.
   - People over the cap are held back: broadcasts skip them, and journeys and sequences wait for the next free slot.
   - "Before you send" shows them as an excluded reason: "Frequency cap · N".
   - Admins can switch the cap off.
4. **Marketing budget.**
   - An optional monthly budget per channel (WhatsApp, SMS, email, events/ads), set in Settings → Marketing.
   - "Before you send" shows the design's budget lines: "This send ₦X · ₦Y left this month".
   - Going over the budget warns but does not block. Sending anyway is recorded in the audit log.
   - Spend uses message costs plus `marketing_cost` rows.
5. **Send a test to my WhatsApp** (composer, journeys and sequences).
   - Sends the message, with merge fields filled from a sample contact, to the current member's profile phone. If they have no phone, it shows the "Add your phone number" prompt.
   - Not counted in results or the frequency cap.
6. **Best time per person.**
   - A composer option: "Send at each person's best time, within 24 h".
   - Each contact's best hour comes from their own read history (at least 3 reads). Contacts with fewer use the segment's best time.
   - Always respects quiet hours.
7. **Email as a broadcast channel.**
   - The composer gets Email next to WhatsApp and SMS. It reuses the existing campaign email sending, consent checks and link tracking.
   - Results show sent/delivered/opened-the-link/clicked/replied. The label is "Opened the link", not "Read", per W16 item 17.
   - Campaigns keeps working as it does.
8. **Event reminders are sent.**
   - The reminders created on the Event page (W18-B) are dispatched by the existing jobs at their scheduled time, on their channel (WhatsApp template, SMS or email).
   - They respect consent, DND and quiet hours, and are marked sent with counts.
   - "Thanks, slides and recording" goes only to checked-in attendees.
9. **"Message attendees" pre-fills the audience.**
   - The broadcast composer accepts an event audience (all registered, confirmed, checked-in or no-show).
   - "Message attendees" opens the composer with it chosen.
10. **Do-not-disturb contacts are left out of the audience up front** (W18-A behaviour). Confirmed, no change.

## W19-B: journeys, sequences and QA (one agent, after W19-A merges)

11. **Journey versions.**
    - Editing a live journey creates a draft of the next version. "Publish changes" makes it live.
    - People already inside finish on the version they entered. New entries use the new version.
    - Results can be filtered by version.
    - Restore the design's copy "edits publish as a new version" (W18-A reworded it).
12. **Editable sequence send window.** "Weekdays only, 08:00–18:00 WAT" becomes editable: the days, the start and end hours, and the workspace time zone.
13. **QA "Not scored" includes derived flags.** Calls with a long silence (over 30 s by default, set in QA settings) or a supervisor's "Request review" also enter the QA queue as "Not scored", with the reason shown.
14. **AI second opinion is a per-workspace switch.**
    - Settings → QA gets "Use AI to double-check borderline compliance matches", off by default.
    - It only shows when an AI provider is configured.

15. **Default email sender.**
    - Settings → Marketing (built in W19-A, `settings-marketing-page.tsx`) gets "Default sender": a from-name and a from-address, validated as an email.
    - The broadcast composer's From field is pre-filled from it and can still be changed per broadcast.
    - Starting an email broadcast uses the composer value, then the setting, then `MARKETING_FROM_EMAIL`. Only if all three are empty does it return the existing 400, which the UI shows as "Set a default sender in Settings → Marketing" with a link.
16. **Event reminders keep counting toward the frequency cap** (decided, no change). Make sure Settings → Marketing says so in the cap's help text.

## Rules
- Same bar as W18 (`docs/streams/W18-marketing.md`):
  - exact Relay styling with tokens only, i18n in en, fr and pcm, dark mode and phone width;
  - tenant_id and RLS on every new table, with isolation routes added;
  - tests for each item.
- Not a financial app: no NIN/BVN.
