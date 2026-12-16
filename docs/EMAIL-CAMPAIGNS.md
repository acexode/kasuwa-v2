# Email campaigns: one flow (design note)

Status: implemented on branch `claude/camp-authoring-88b9cd`. Owner: email authoring and sending.

## Problem

Two email flows existed:

| | `/campaigns` | `/marketing/broadcasts` (channel = email) |
|---|---|---|
| Audience | mailing list (`campaign_list`) | segment or event attendees |
| Editor | TipTap | plain `Textarea`, converted by `toHtml` |
| Sending | `CampaignsService.sendTick` | `BroadcastsService.sendTick` → `CampaignsService.sendForBroadcast` into a hidden `message_campaign` |
| Consent, frequency cap, budget | none | yes |
| A/B | `campaign_ab_test` (email) | none |

Both already end in the same pipeline (`CampaignsService.sendOne`: merge fields, unsubscribe link and
header, open/click tracking, bounce and complaint feedback, usage limits). Only authoring and audience
differed.

## Decision

**`message_campaign` is the one email campaign.** `/campaigns` is the one email flow.

* A campaign targets exactly one audience: a **list** (`list_id`), a **segment** (`segment_id`) or an
  **event's attendees** (`event_audience`, the same shape the broadcast composer used).
* Segment and event audiences are resolved at send time by `BroadcastsService`'s audience query, so they get
  the same consent, suppression, duplicate and frequency-cap rules the broadcast composer had. The
  marketing module registers this resolver with `CampaignsService` (`registerAudienceResolver`). Campaigns
  live in the messaging module, which marketing depends on, so the dependency stays one-way.
* One editor everywhere: the drag-and-drop designer (renderer and model in `packages/shared/src/email`), with a
  read-only HTML view, an "edit as HTML" code mode and HTML import. Text blocks use the same TipTap editor as the rest of the app. Its design JSON is stored in `message_campaign.design`; the
  rendered email-safe HTML is `body_html`, which is what the pipeline sends.
* SMS and WhatsApp stay broadcasts (`broadcast` tables, `/marketing/broadcasts`). Choosing "Email" in the
  broadcast composer, or opening `/marketing/broadcasts/new?channel=email`, redirects to
  `/campaigns/new` and carries `segment` / `event` / `status` over.
* Old broadcasts with channel email keep working: the API still accepts and sends them (history and
  in-flight sends must not break), and their pages stay. Nothing creates new ones from the UI.

## URLs

* `/campaigns` list, `/campaigns/new`, `/campaigns/[id]` (edit a draft; sent or sending campaigns show a notice).
* `/marketing/broadcasts/new?channel=email[&segment=…][&event=…&status=…]` redirects (server side) to
  `/campaigns/new` with the audience carried over. Picking "Email" in the broadcast composer does the same.
* Email broadcasts that already exist keep their own pages (`/marketing/broadcasts/<id>` and its results) and an
  email *draft* broadcast still opens in the old composer, because a `broadcast` row cannot be edited as a
  `message_campaign`. Nothing in the UI creates new ones.

## Data (migration `20270115010000_camp_authoring_email_flow.sql`)

`message_campaign` gains: `segment_id`, `event_audience`, `preheader`, `plain_text`, `design`,
`utm` (jsonb: enabled, source, medium, campaign, term, content), `parent_campaign_id`, `resend_kind`
(`non_openers`). New tenant tables, both with RLS: `email_design_template`, `email_saved_block`.
Starter templates ship in code, not in the database.

## Sending changes (all in `CampaignsService.sendOne` / `schedule`)

1. Dynamic blocks (`<!--kasuwa:if …-->`) are evaluated for the recipient before merge fields.
2. Merge fields, then UTM tags on tracked links, then tracking instrumentation (so click reports
   record the tagged URL).
3. Preheader is injected as a hidden first element; `plain_text` (or a generated alternative) is sent as
   the `text` part.
4. Footer unsubscribe link is still appended when the body has none.

## Resend to non-openers

`POST /campaigns/:id/resend-non-openers` clones a *sent* campaign into a new draft with a new subject
and an audience of the original's deliveries that were sent, never opened, and not unsuppressed since.
It is a normal campaign afterwards (own schedule, tracking, A/B). Apple Mail Privacy Protection
inflates opens; the UI says so.

## Out of scope here

Campaign reporting and stats pages and the import/export module belong to the reports session.
`CampaignsService.stats` is untouched.
