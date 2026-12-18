# Relay ⇄ Kasuwa handshake: Kasuwa side (branch `feat/relay-handshake`, not pushed)

Status: for owner review together with Relay's `docs/KASUWA-HANDSHAKE.md`. Opt-in per tenant: with no `dialler` connection, nothing here runs. Q2/Q3/Q5/Q10 are proposals until the owner decides.

## 1. Webhook (Relay bridge → Kasuwa)

`POST /api/v1/telephony/webhooks/:tenantId/:connectionId` (public). Header `x-kasuwa-signature: t=<unix seconds>,v1=<hex>`; `v1` = HMAC-SHA256 over `"<t>.<canonical JSON body>"`, keyed by the connection's webhook secret. Tolerance ±300 s. Canonical JSON: keys sorted recursively, no whitespace, `undefined` keys dropped, arrays keep order. Body = one frame, an array of frames, or `{frames:[...]}`. Duplicate `event_id` is ignored (idempotent), so retry freely. Test vectors: `signature-vectors.json` (published test secret).

## 2. Frame schema

Frame: `{ type:"event", event_id:string (required, unique), occurred_at:ISO-8601 (required), name:string, payload:object }`.

| `name` | Kasuwa kind | Required payload | Optional payload |
|---|---|---|---|
| `call.state_changed` | `new_state` `originating`/`ringing` → call.ringing, `bridged` → call.answered, `ended` → call.ended | `call_id`, `new_state` | all "call fields" below |
| `call.esl_channel_hangup_complete` | call.ended | `call_id` | `hangup_cause` or `raw_hangup_cause`, `wrap_seconds`, call fields |
| `call.recording_available` | call.ended + recording | `call_id` | `storage_key` (recording ref), call fields |
| `call.dispositioned` | call.dispositioned | `call_id` | `disposition_code`, `notes`, `agent_id`, `campaign_id`, echoed ids |
| `agent.state_changed` | agent.state | `agent_id`, `new_status` (`offline`,`available`,`dialing`,`on_call`,`wrap_up`) | `campaign_id`, `current_call_id` |

Call fields (all strings unless noted): `agent_id`, `campaign_id`, `direction` (`inbound`/`outbound`), `caller_id_number`, `destination_number` (or `from`/`to`), `queue_name`, `carrier`, `external_person_id` (Kasuwa person uuid, echoed from dial), `external_ref` `{type:"ticket"|"lead"|"opportunity", id:uuid}` (echoed from dial). Echoed ids must appear on **every** event of the call. Unknown fields are ignored. Fixtures: `fixtures/*.json` (tested in `relay-handshake.unit.test.ts`).

Behaviour: `external_person_id` wins over number matching when it names a live person of the tenant (otherwise ignored, falls back to last-9-digit match); `external_ref` links the call to the ticket/lead/opportunity. Agents map via `telephony_agent` (`agent_id` ↔ member).

## 3. Dial (Kasuwa → Relay), `POST <baseUrl>/v1/calls/dial`

Headers `Authorization: Bearer <service credential>`, `X-Tenant-ID: <Relay tenant slug>`. Body: `number` (E.164), plus when known `campaign_id`, `agent_id` (the Relay agent id from `telephony_agent`, never the Kasuwa member id), `caller_id_number` (connection `config.callerId`, a number; Relay resolves it to the campaign trunk. `trunk` is a gateway name and is not sent), `external_person_id`, `external_ref`. New fields are only sent when set, so an older Relay still places the call.

## 4. Secrets: nobody but the owner sees them

Either **Settings → Telephony** in the web app (API token field; webhook secret shown once on create), or from the owner's own terminal: `scripts/create-relay-connection.mjs` (reads `RELAY_API_TOKEN` etc. from the environment, prints the webhook path and secret once). `config.callerId` is set only through that script or the API (no UI field yet).

## 5. Running Kasuwa on the Mac for the test (least memory)

Needed: Postgres 16 + pgvector (port 5440) and Redis (6390), the API (4100). The web app (3100) is optional (only for Settings → Telephony and the call screens). No other containers. Do not start Docker while Relay's stack is up (and vice versa): owner starts it.

1. `.env` from `.env.example` (own DB, e.g. `kasuwa_relay`, `ENCRYPTION_KEY` dev value).
2. `npm install`, then `npm run db:create -w @kasuwa/api -- kasuwa_relay`, `npm run db:migrate -w @kasuwa/api`.
3. `SEED_DEMO=1` (see `.env.example`) or `node scripts/seed-demo.mjs` for a tenant, user and a person with the test number.
4. `npm run dev -w @kasuwa/api` (cap Node with `NODE_OPTIONS=--max-old-space-size=1024`).
5. Owner runs `scripts/create-relay-connection.mjs` with Relay's local URL; passes the printed webhook path and secret to Relay's bridge (target: `http://<mac-ip>:4100` + path).
6. Map an agent: Telephony agents screen (or SQL: set `telephony_agent.member_id` for the Relay agent id).
7. Click-to-call from a person/ticket; watch the call appear with the person and ticket linked.
