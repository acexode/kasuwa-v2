# Contact centre (W4-6)

One Nest module (`ContactCentreModule`) made of five folders: `telephony/` (this one), `dispositions/`, `scripting/`, `qa/`, `wallboards/`.
Web: `apps/web/src/features/{telephony,scripting,qa,wallboards}`.

## Ports

| Port | Direction | Where | Fallback until wave 5 |
|---|---|---|---|
| `TELEPHONY_PORT` | **provided** (consumers: W4-1, W4-3) | `ports.ts` `TelephonyPort`: `clickToCall(ctx, {to, personId?, leadId?, ticketId?, opportunityId?, campaign?})`, `callHistory(ctx, {object, id}, limit?)`. Implemented by `TelephonyPortService`, exported from `TelephonyModule`. | n/a |
| `CONSENT_PORT` | consumed (W4-9) | `canContact(ctx, {personId?, number, channel:'voice', purpose})` | Unbound. Only consulted when the connection has `config.enforceConsent = true`; then an unbound port **denies** the call. |
| `OPEN_TICKETS_PORT` | consumed (W4-3) | `openTickets(ctx, personId, limit)` for the screen-pop | `RecordsTicketLookup` reads the `ticket` object if it exists and has a `contactId`/`personId` field, else `[]`. |
| `WFM_PORT` | consumed (WFM) | `scheduleAdherence(ctx, memberIds, at)` | Unbound: `GET /telephony/adherence` answers `{configured:false}`. |
| `MISSED_CALL_LEAD_PORT` | consumed (W4-1) | `captureMissedCall(ctx, {number, callId})` after a missed inbound call | Unbound: no-op. |
| `WALLBOARD_SOURCES` | provided internally | `computed` and `dialler` drivers (`wallboards/`) | n/a |

## `TelephonyProvider` SPI (`provider.ts`)

`clickToCall`, `hangup`, `submitDisposition`, `campaignControl`, `callDetail`, `listAgents`, `listWaiting`, `fetchRecording`, `consoleUrl`, `normalizeEvents(raw) -> ProviderEvent[]`.
Events in: `call.ringing | call.answered | call.ended | call.dispositioned | agent.state`. Drivers live in `drivers/`; register new ones in `TELEPHONY_PROVIDERS` (a `Map` provided in `telephony.module.ts`). Tests grab the `fake` driver from that map.

## Event ingestion

`POST /api/v1/telephony/webhooks/:tenantId/:connectionId` (public, not in OpenAPI). Header `x-kasuwa-signature: t=<unix seconds>,v1=<hex>` where the MAC is HMAC-SHA256 of `"<t>.<canonical JSON body>"` (keys sorted recursively) keyed by the connection's webhook secret (shown once on create / rotate). 5-minute tolerance. Unknown connection, wrong tenant and bad signature all return the same 401. Events are idempotent per `(provider, eventId)` (`telephony_event`), applied one transaction each, and out-of-order safe (a call never moves backwards; stale agent states are ignored).

## Dialler driver: endpoints and events used

REST (`<baseUrl>/v1`, `Authorization: Bearer <apiToken>`, `X-Tenant-ID: <externalTenantId>`): `POST /calls/dial`, `POST /calls/:id/hangup`, `GET /calls/:id`, `POST /calls/:id/disposition`, `POST /campaigns/:id/pause|resume`, `GET /agents`, `GET /calls/waiting`, `GET /calls/:id/recordings/CUSTOMER/audio`.
Events: the dialler only publishes on its WebSocket (`calls` and `agents` streams). A relay (to be run by the dialler team, not built here) posts each frame unchanged, or `[frames]`, or `{frames:[...]}`, to the webhook; `mapDiallerFrame` maps `call.state_changed`, `call.esl_channel_hangup_complete`, `agent.state_changed` (and `call.recording_available` / `call.dispositioned` if they add them).

### Gaps in the dialler (we did not modify it)

1. No outbound webhook: needs the relay above, or a Kasuwa WebSocket client.
2. The WS call frames carry no from/to/direction. The driver calls `GET /calls/:id` to fill them (the snapshot expires when the call ends, so a short call may arrive without numbers); the relay may also enrich frames (`direction`, `caller_id_number`, `destination_number`).
3. No disposition event and no recording-ready event on the WS (recordings are on the `calls.recordings` Redpanda topic); `call.dispositioned` / `call.recording_available` frames are accepted if the relay produces them.
4. API auth is per-user JWT; click-to-call dials as whoever owns the stored `apiToken`, so the dialler needs a service credential per tenant with the agent role. The dial request cannot name which agent's softphone rings.
5. No recording delete endpoint: Kasuwa retention drops its reference and playback; the file is removed by the dialler's own `RECORDINGS_RETENTION_DAYS`.
6. No ASA/SLA metrics (ClickHouse rollups are hourly), so wallboards compute those from Kasuwa call records.

## Outbox events (for workflows and the WFM team)

`call.ringing`, `call.answered`, `call.ended`, `call.missed`, `call.dispositioned`, `recording.played`, `recording.purged`, `agent.state_changed` (`{externalAgentId, memberId, state, previousState, campaign, callExternalId, at}`), `qa.evaluation_submitted`, `qa.dispute_raised`, `qa.dispute_resolved`. Call payload: `callId, direction, status, from, to, campaign, agentId, personId, companyId, opportunityId, leadId, ticketId, durationSeconds, talkSeconds, dispositionCode, programmeId`.
Workflow: triggers `ext.call_ended`, `ext.call_missed`, `ext.call_dispositioned` (filters `direction`, `campaign`, `dispositionCode`); action `ext.start_dialler_campaign` `{campaign, action: start|pause|resume|stop, programmeId?}`.

## Realtime

`GET /telephony/stream` (SSE; `?access_token=&tenant=`): `screen-pop`, `agent.state`, `call.updated`. `GET /wallboards/:id/stream`: `snapshot` every `refreshSeconds`. Screen-pop = contact by last-9-digit match (indexed), last 5 timeline entries, open tickets (port), plus contributors (the programme script registers one).

## Permissions

Existing flags: `RECORDING_PLAYBACK`, `SCRIPT_PUBLISH`, `DISPOSITION_EDIT`, `QA_DISPUTE_REVIEW`. New (appended): `TELEPHONY_ADMIN` (connections, agents, policies, legal hold, wallboard admin, campaigns, WFM), `QA_MANAGE` (scorecards, sampling, calibration, AI scoring, creating evaluations). Click-to-call, history, dispositions and scripts-run need only object access on `call`.

## Data

`call` is a standard object over `call_record`. Lead and ticket links are soft UUIDs (those objects ship in W4-1 and W4-3). Other tables: `telephony_connection` (secrets AES-GCM), `telephony_event`, `telephony_agent`, `call_transcript`, `recording_policy`, `disposition_tree`/`disposition`, `call_script`/`call_script_version`/`script_run`, `qa_*`, `wallboard`. All tenant tables have RLS; programme-scoped ones use programme visibility.
