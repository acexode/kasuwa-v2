# Moving from Zoho to Kasuwa: migration guide

One page for whoever runs the cut-over. Everything below is done in the web app (Import on each list, plus **Migration** in the sidebar). No Zoho API access is needed: it works from Zoho's CSV/XLSX exports.

> **Read this first: column names are unverified.** The Zoho presets map Zoho column headers to Kasuwa fields, but none of the header names were checked against a real export file. Zoho's help pages describe how to export, not the header row, and a CRM export may use field labels or API names depending on how it is produced. In the wizard, a preset shows how many columns it matched and how many it left alone, and always carries an "unverified" warning. **Export 20 rows from the client's Zoho first, apply the preset, and fix the mapping by hand where it missed.** Save the corrected mapping as a template for the real run.

## 1. Import order

Relations (a contact's account, a deal's contact) are matched **by name** against records that already exist, so order matters.

| Step | What | Zoho export | Kasuwa preset |
|---|---|---|---|
| 0 | Opt-out data (below) | Campaigns: unsubscribed, hard bounced, spam complaints; CRM contacts with *Email Opt Out* | **Migration** page |
| 1 | Accounts | CRM > Accounts | Zoho CRM: Accounts |
| 2 | Contacts | CRM > Contacts | Zoho CRM: Contacts (links *Account Name* to step 1) |
| 3 | Leads | CRM > Leads | Zoho CRM: Leads |
| 4 | Deals | CRM > Deals | Zoho CRM: Deals (links account and contact by name) |
| 5 | Tickets | Desk > Tickets list export | Zoho Desk: Tickets (history and attachments are not in a list export) |
| 6 | Mailing lists | Campaigns > each list | **Migration** page, kind "mailing list" |

Rules of thumb:
- Choose **update** or **skip** duplicates (match on email for contacts and leads, name for accounts) so a re-run does not double records. A re-run of the whole file is safe.
- A name that cannot be matched (a contact whose account is not in Kasuwa) is **rejected row by row**, not guessed. Download the rejected-rows file, fix, re-import only that file.
- Select fields (lead status, deal stage, ticket priority) must match an option label that exists in Kasuwa, otherwise the row is rejected. Create the missing options first.
- Dates are read day/month/year unless you switch the file to month/day/year in the options.

## 2. Opt-outs come first: suppression data

Contacts exported from Zoho carry no reliable "do not email" state. The unsubscribed, bounced and spam-complaint lists live in Zoho Campaigns. **Load them before any contact file**, or people who opted out can be emailed after go-live.

On the **Migration** page upload one file per kind:

| Kind | Effect |
|---|---|
| Unsubscribed | Added to the tenant suppression list (reason *unsubscribe*) **and** written to the consent ledger as an email-marketing withdrawal on that address. |
| Hard bounced | Suppressed (reason *bounce*). |
| Spam complaint | Suppressed (reason *complaint*) and withdrawn in the consent ledger. |
| Soft bounced | Ignored on purpose: soft bounces are temporary. |
| CRM contacts with *Email Opt Out* | Only the rows flagged opted-out are used. |
| Mailing list | Creates (or reuses) a campaign list of that name and adds the members, linking each to an existing contact by primary email. |

Why both a suppression row and a consent row: the suppression list blocks sending at the campaign layer, and the withdrawal is recorded against the **address** (not a contact record), so it still applies to contacts imported later and shows in the audit trail. Both steps are idempotent: uploading the same file twice changes nothing the second time. Each upload is logged in the history table.

**Pre-flight check.** When you press Import on a contacts or leads file that maps an email column, Kasuwa checks whether opt-out data was imported. If not it shows a red warning and asks you to tick "I understand" before it will start. It also warns if the file has an opt-out column (for example *Email Opt Out*) that nothing used.

Not carried over (cannot be, from exports): per-topic subscription preferences and the unsubscribe *reason* text. Opt-outs from Zoho apply to all marketing email.

## 3. Throughput and limits (measured)

Load test: a generated **100,000-row contacts CSV** (first and last name, email, phone, city) through the real background worker against Postgres 16, create mode, on a shared developer laptop.

| | Rows/second | 100,000 rows |
|---|---|---|
| Before (one transaction per row) | about 26 | about 1 hour (extrapolated from a 3,000-row run) |
| After (one transaction per batch of 200, metadata read once per batch) | about 108 | **15 min 22 s, 0 errors** |

- Memory stayed under 400 MB heap for the whole run; the worker streams the file.
- Jobs are resumable: a crash or restart continues after the last committed batch.
- The upload cap is 200 MB per file. XLSX files stream too, but **XLSX throughput was not measured**; prefer CSV for anything over 50,000 rows.
- Duplicate checking adds one lookup per batch, not per row. Match fields with heavy duplication make that lookup larger; it was not load tested with update mode.
- Relation-by-name matching (account name on contacts) does one lookup per batch per relation column, cached for the run. It is an exact-name match.
- Import workflows, automations and outbox events still fire for each created record, as for any other write. If the destination has many workflows, expect the same slowdown as normal data entry, and consider pausing non-essential workflows during the load.
- The in-app progress page polls with a user token that lasts 15 minutes. The job keeps running if the page is closed; reopen the import to see progress.

## 4. Campaign reports (why numbers differ from Zoho)

The report pages (**Campaign reports** in the sidebar) cover per-link clicks and a click map, geography, device and email client, bounce and unsubscribe reasons, side-by-side comparison of 2 to 6 campaigns, and a per-contact history. Differences worth explaining to the client:

- **Opens are estimates.** Apple Mail Mail Privacy Protection downloads images in the background for every message, so Apple opens are inflated; Gmail and Yahoo fetch images via their own servers. The report separates *opens without Apple Mail* and says how many were left out. Use clicks as the reliable signal.
- **Bots and scanners are removed.** Machine opens are stored but not counted. Clicks within 5 seconds of sending are treated as security scanners and shown separately.
- **Geography needs the edge.** IP addresses are never stored. Country (and city, if provided) is copied from headers your hosting edge adds: `CF-IPCountry`/`CF-IPCity` (Cloudflare), `CloudFront-Viewer-Country`/`CloudFront-Viewer-City`, or `X-Vercel-IP-Country`/`X-Vercel-IP-City`. Without such a header the report says location is unavailable instead of guessing. Set `CAMPAIGN_GEO_CITY=off` to keep country only. Opens through Apple, Gmail or Yahoo proxies are left out of the map because they show the provider's location.
- **Reasons depend on the source.** Bounce category and unsubscribe reason appear only where the provider or the unsubscribe page recorded one; everything else is "Not given".

## 5. Go-live checklist

1. [ ] Export 20 rows of each Zoho list; apply the preset; fix and save the mapping as a template. Note any header that did not match (update the preset names in `zoho-presets.ts` so they become verified).
2. [ ] Create select options, custom fields and pipeline stages in Kasuwa that the data needs (lead statuses, deal stages, ticket priorities).
3. [ ] Import **suppression data**: unsubscribed, hard bounced, spam complaints, and CRM opt-outs. Check the history table counts against the Zoho counts.
4. [ ] Import accounts, then contacts, leads, deals, tickets, with duplicate handling set to update or skip. Download and resolve every rejected-rows file.
5. [ ] Import mailing lists. Confirm each list's member count and that suppressed members are reported.
6. [ ] Spot-check 10 known opted-out people: open each contact, confirm email shows as blocked (consent withdrawn or suppressed) and that a test campaign skips them.
7. [ ] Send a test campaign to an internal list; confirm links track and the click map fills in; confirm the unsubscribe link works.
8. [ ] Verify the sending domain (SPF, DKIM, DMARC) and warm up volume; Zoho's reputation does not transfer.
9. [ ] Freeze Zoho: final delta export of anything changed since step 4 (opt-outs first), re-import with update.
10. [ ] Point forms, web-to-lead and email forwarding at Kasuwa, then switch Zoho to read-only.
11. [ ] Keep the Zoho export files and the rejected-rows files for at least the retention period.
