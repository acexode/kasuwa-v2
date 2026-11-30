# S6: Email, calendar, campaigns (spec K8, K7 calendar, K11 email campaigns)

## Off-limits in Twenty (Enterprise)
Do **not** open:
- `twenty-server/src/modules/emailing/services/campaign-tracking-content.service.ts`
- `core-modules/emailing-domain/{services/email-group-access.service.ts,services/unsubscribe-hostname.service.ts,exceptions/email-group-access.exception.ts,filters/email-group-access-graphql-api-exception.filter.ts}`
- any other file with the Enterprise header

## AGPL reference you may read
- server `modules/{messaging,messaging-webhooks,calendar,connected-account,connected-account-sync-webhooks,blocklist,match-participant,contact-creation-manager,emailing}`, `core-modules/{email,emailing-domain,imap-smtp-caldav-connection,short-link}`, `metadata-modules/{message-channel,message-folder,calendar-channel,connected-account}`
- `twenty-emails`
- front `activities/{emails,calendar}`, `accounts/`, `settings/accounts`

## API deliverables (`apps/api/src/modules/{connected-accounts,messaging,calendar,campaigns}`)
1. **Connected accounts**:
   - Providers: Google (Gmail API and Calendar), Microsoft (Graph mail and calendar), IMAP/SMTP/CalDAV (with a connection test).
   - OAuth flows store encrypted tokens and refresh them automatically. User- or tenant-scoped.
   - Real OAuth needs client IDs the dev box lacks. Build the flows against config, and make **IMAP/SMTP work end-to-end** against a local test server (e.g. `smtp4dev` or GreenMail in tests via testcontainers, or a mocked IMAP library). The Gmail and Graph drivers are tested with recorded fixtures.
2. **Mail sync**:
   - Channels per account. Folder policy: all folders or selected.
   - Staged sync state machine (pending → list fetch → import → failed) with cursor, backoff and throttling.
   - Cron plus push webhooks (Gmail Pub/Sub and Graph subscriptions, with their endpoints and renewal jobs).
   - Message, thread and participant tables. Threading via provider IDs and headers. Quoted-history stripping.
   - Import filters: personal domains, groups, bulk mail, spam.
   - **Write-back** of read and archive state (beyond Twenty).
3. **Participant matching** to people, companies and members (rematch when a person's emails change). **Auto-create contacts and companies** per policy (sent and received, sent only, none), deriving the company from the domain via a public-suffix list.
4. **Blocklist**: member or tenant scope, by email or domain. Adding an entry cleans up imported data.
5. **Visibility per channel**: metadata only, subject, or everything. Enforced on read.
6. **Composer API**: send from an account or alias with to/cc/bcc, reply-to, threading headers, attachments (S4 files if merged), inline images and drafts. Sent mail is persisted and linked to records.
7. **1:1 templates and snippets with merge fields** (beyond Twenty), plus **open and click tracking on 1:1 mail** (opt-in per send).
8. **Shared inboxes ("email groups")**:
   - Team address → per-channel inbound address.
   - Inbound driver interface: an SMTP inbound listener for dev, and SES/Resend webhooks.
   - Tenant-scoped channel with full visibility. The orchestrator will later route these into the omnichannel inbox.
9. **Sending domains**: driver interface (SES, Resend, log) that generates and verifies DKIM, MAIL-FROM and DMARC records, with a verification cron.
10. **Campaigns**:
    - Lists and members, `message_campaign` (draft, scheduled, sending, sent; counters), per-recipient `campaign_delivery` state, suppression list.
    - Bounce and complaint feedback webhooks.
    - Open pixel and click redirect via short links, with bot-open classification.
    - Unsubscribe topics, a public preference page and the List-Unsubscribe header.
    - Throttled sending job. Merge fields.
11. **Calendar**:
    - Sync events and participants (Google, Microsoft, CalDAV), with RSVP status and conference link.
    - Create events from the CRM with attendees, recurrence and conferencing, and send invitations.
    - Auto-create contacts from participants (policy setting). Exclude private events.
    - **Booking pages** (beyond Twenty): availability rules, buffers, a public booking page endpoint, confirmation email, and an `onBooked` event for workflows.
12. **Transactional email**:
    - Templates built with `react-email`: invite, password reset, 2FA, notification digest, report delivery.
    - Translated with ICU messages.
    - Provide the real `Mailer` implementation that S2 and S5 coded against.
13. **Workflow integration**: register a trigger "email received" and actions "send email" and "draft email" via S5's registries if merged. Otherwise expose services and note it.
14. **Timeline types**: email linked, calendar event linked.

## Web deliverables (`apps/web/src/features/{email,calendar,campaigns,settings/accounts}`)
- **Accounts settings**: connect Google, Microsoft or IMAP; sync status; folders; visibility; blocklist; contact-creation policy.
- **Email widget and thread view** on record pages, a register with S4's widget slot (or a standalone component if it is not merged).
- **Composer side panel** with templates, merge-field picker, attachments, tracking toggle and a schedule-send option.
- **Calendar views**: calendar widget on records, a "my calendar" page, an event-create side panel, and a booking pages admin.
- **Campaigns**: list, editor (rich text, merge fields, audience = list or view), schedule, a stats dashboard (sent, delivered, open, click, bounce, unsubscribe), and an unsubscribe-topics admin.
- **Sending domains** settings page with the DNS records to copy.

## Done when
- IMAP/SMTP sync and send work end-to-end in tests.
- Gmail and Graph are tested with fixtures.
- Campaign sending, tracking and unsubscribe are tested, as are booking pages.
- Isolation cases cover messages and visibility levels.
