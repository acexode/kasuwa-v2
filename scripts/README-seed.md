# Demo data seeder

`scripts/seed-demo.mjs` fills the local demo workspace (Nigerian and West African B2B and BPO data) through the public HTTP API only. No SQL, so RLS and business rules apply. Plain Node 22+, no dependencies.

```
npm run seed:demo                         # create whatever is missing (safe to repeat)
npm run seed:demo -- --reset              # delete what the seeder created
npm run seed:demo -- --only tickets,kb    # run some steps (companies people catalogue opportunities leads tasks notes
                                          #   quotes invoices deposits doc-activity service-setup tickets survey kb kb-insights marketing inbox
                                          #   forecast wallboard)
npm run seed:demo -- --verbose
```

The API must already be running. Defaults: `http://127.0.0.1:4100/api/v1`, tenant `demo-workspace`, user `demo@kasuwa.local` / `Kasuwa-Demo-2026!`. Override with `KASUWA_API`, `KASUWA_TENANT`, `KASUWA_EMAIL`, `KASUWA_PASSWORD`.

**Idempotency.** Every item has a natural key (company name, person e-mail, opportunity name, ticket subject, note title, `[demo:key]` in invoice notes, a fixed external id on calls, a `(demo)` suffix on surveys and channels). Each run looks the key up first, so a second run creates nothing. Reset regenerates the same keys, so there is no manifest.

**Limits worth knowing**
- Only the demo user exists, so everything is owned by and assigned to that user (extra members need a separate signup per person).
- Issued invoices and sent quotes are legal records: the API refuses to delete them, so `--reset` leaves them (and says so). Re-running after a reset reuses them.
- Knowledge articles stay "in review": the author cannot approve their own article and there is no second member.
- Broadcasts have no delete endpoint; reset only cancels the draft.
- Conversations come from signed webhooks (WhatsApp, SMS log driver) and the public web chat API. Agent replies can be refused during quiet hours.
- The fiscal calendar, payment provider key (`log`, demo secret) and forecast adjustment history are shared settings and are not removed by reset.

**Call centre board data (W14-B).** After `--only callcentre,survey`, run `node scripts/seed-callcentre-board.mjs` (`--reset` removes it). It adds 24 demo agents, a month of calls and QA scores, today's queue traffic, callers waiting, flagged calls with transcripts and a QA scorecard for the Wallboard, QA review and Leaderboard screens. The API cannot create other agents, so it writes to the database directly with the tenant context set (it reads `DATABASE_OWNER_URL` from `.env`).

**Marketing screens (W18-A).** After the main seed, `node scripts/seed-marketing-w18.mjs` adds consent grants and withdrawals, DND numbers, person segments with rule groups, four journeys with enrolments, SMS and WhatsApp broadcasts, approved WhatsApp templates, a USD to NGN rate and two finished WhatsApp broadcasts with delivery receipts and replies (SQL, because those come from provider webhooks). Safe to repeat.

**Sequences, Forms and Events screens (W18-B).** After the W18-A seed, `node scripts/seed-marketing-w18b.mjs` adds four sequences (two active, one paused, one draft) with enrolments, sends, opens and tasks, five forms with a month of views and submissions, six events (three upcoming, three past) with registrations and reminders, lead scores and a round-robin lead assignment rule. The sends, views and registrations are written with SQL because the demo has no mailbox, visitors or provider webhooks. Safe to repeat.

**A/B tests and Attribution screens (W18-C).** After the W18-B seed, `node scripts/seed-marketing-w18c.mjs` adds 1,600 demo contacts, four A/B tests (a WhatsApp message test waiting on a winner, a finished SMS test with no clear winner, a WhatsApp send-time test whose winner has gone out, and an email subject-line test on a campaign), 34 won deals with real paths through forms, events, broadcasts and journeys plus six with none, and two recorded costs. Sends, reads, replies, opens and purchases are written with SQL because the demo has no WhatsApp, SMS or mail provider. Safe to repeat.

**Contact 360 (W12-B, W12-C).** After the main seed, `node scripts/seed-contact360-w12b.mjs` adds one well-known contact (marked VIP, prefers Yoruba) with deals, a DND number, a consent history, recorded calls and a WhatsApp conversation. Then `node scripts/seed-contact360-w12c.mjs` adds what the rest of the contact page shows: the conversation's messages, a call transcript with a promise in it, two invoices (one paid by bank transfer, one overdue), a ticket with an SLA, an internal note and an address with a landmark. Messages, transcripts, invoices and payments are written with SQL because the demo has no WhatsApp, telephony or payment provider. Both are safe to repeat.
