# Omnichannel inbox (W4-5)

One Nest module, `OmnichannelModule`, spread over five folders:

| Folder | What lives there |
|---|---|
| `channels/` | `ChannelProvider` SPI (`spi.ts`), drivers, accounts and templates, outbound `ChannelSendService`, inbound `InboundService`, web chat visitor API, public controller, workflow registrations, ports |
| `inbox/` | `conversation` and `chatMessage` standard objects, conversation data layer, agent actions (reply, notes, canned responses, bulk, transfer), SSE with collision detection, the once-a-minute tick (SLA breaches, snooze wake-up) |
| `routing/` | queues, agent profiles (presence, skills, per-channel capacity), push and pull assignment, overflow |
| `chatbots/` | flow schema and validator, pure engine, runtime (sends, field writes, handoff) |
| `ussd/` | menu tree schema, stateless engine, Africa's Talking style callback |

## Ports

### Provided: `CHANNEL_SEND_PORT` (consumers: W4-3, W4-4, W4-6)

```ts
import { CHANNEL_SEND_PORT, type ChannelSendPort } from '../channels/ports';
constructor(@Inject(CHANNEL_SEND_PORT) private readonly channels: ChannelSendPort) {}

const r = await this.channels.send(ctx, {
  channel: 'WHATSAPP',                 // WHATSAPP | SMS | WEBCHAT | MESSENGER | INSTAGRAM | TELEGRAM
  purpose: 'transactional',            // marketing | transactional | service
  personId,                            // or `to` (E.164 / handle) or `conversationId`
  template: { name: 'order_update', language: 'en', variables: ['Ada', '#42'] },
  idempotencyKey: `seq:${stepId}:${personId}`,
  tag: 'sequence:welcome',
});
if (r.status === 'BLOCKED') /* r.reason: NO_CONSENT | NO_RECIPIENT | OUTSIDE_WINDOW | TEMPLATE_NOT_APPROVED | NO_CHANNEL | INVALID */
if (r.status === 'FAILED')  /* provider rejected it; the message is stored as FAILED */
```

`OmnichannelModule` exports the token, so import the module (or rely on a global re-export by wave 5) to inject it. `estimate()` returns an indicative cost (USD micros, by country) before a broadcast; `listTemplates()` powers template pickers.

Rules the port enforces, so consumers do not have to:

- **Consent.** `marketing` needs `CONSENT_PORT.canContact(...)` to say yes. Until W4-9 binds that port, marketing is blocked (`NO_CONSENT`); `transactional` and `service` pass.
- **WhatsApp 24-hour window.** Free text, media and interactive messages only inside 24 h of the contact's last inbound message. Outside it only an APPROVED template goes (`OUTSIDE_WINDOW`, `TEMPLATE_NOT_APPROVED`).
- **SMS routes.** `marketing` uses the promotional route, everything else the transactional (DND-bypassing) route. An account can restrict itself with `config.routes: ['PROMOTIONAL' | 'TRANSACTIONAL']`. With several SMS accounts the cheapest for the destination country goes first and a failure falls back to the next.
- **Idempotency.** The same `idempotencyKey` returns the first result for 24 h.
- Every send is a `chatMessage` in a `conversation` (created on demand), appears on the contact's timeline, and emits `message.sent`.

### Consumed (each has a safe fallback until wave 5 binds the real thing)

| Token | Owner | Interface | Fallback |
|---|---|---|---|
| `CONSENT_PORT` | W4-9 | `canContact(ctx, { personId, channel, purpose, address })` with `channel` lower-case (`whatsapp`, `sms`) | marketing denied, service and transactional allowed |
| `BUSINESS_HOURS_PORT` | W4-3 | `addBusinessTime(ctx, start, minutes, calendarId)` | plain elapsed time |
| `LEAD_PORT` | W4-1 | `captureLead(ctx, { name, phone, email, message, channel, programmeId }, source)` | not configured: no lead; the conversation stays unlinked until an agent links or creates a contact |
| `ANSWER_BOT_PORT` | W4-3 | `answer(ctx, question, { language })` returning `{ answer, citations }` or null | the S7 gateway without knowledge-base context; a bot with neither hands off |

All four are injected with `@Optional()`, so wave 5 only has to provide the token from a global module.

## Webhooks and security

- `POST|GET /api/v1/public/channels/:token` is the single provider webhook. The token selects the channel account; the driver then authenticates the request: Meta `X-Hub-Signature-256` (WhatsApp, Messenger, Instagram), Twilio `X-Twilio-Signature`, Telegram secret header. Africa's Talking and Termii do not sign callbacks, so their unguessable URL token (and an optional `?secret=`) is the credential.
- The raw request body is needed for HMACs, so `app.factory.ts` now creates the app with `rawBody: true`.
- Lookup of token to tenant uses SECURITY DEFINER functions (`kasuwa_channel_by_token`, `kasuwa_ussd_by_token`, `kasuwa_webchat_session_by_hash`) on tables whose RLS is not forced for the owner; the runtime role is still fully filtered.
- Provider secrets are stored AES-GCM encrypted and are never returned by the API.
- One webhook URL can carry several WhatsApp numbers: events name the receiving phone-number id and are routed to the matching account of the same tenant.
- Statuses never move backwards (read before delivered is ignored); inbound retries are de-duplicated on `(account, external id)`.

## Drivers

`ChannelDriver` (see `spi.ts`): `verify`, `handshake`, `parse`, `send`, `estimateCost`, optional `syncTemplates`, `downloadMedia`, `ack`. Drivers take an injectable `fetch`, are pure apart from `send`, and are unit-tested without a network. Shipped: `meta_cloud` (WhatsApp), `africastalking`, `termii`, `twilio`, `log` (SMS), `webchat`, `meta_messenger`, `meta_instagram`, `telegram_bot`. A `fake` driver for every kind exists when `NODE_ENV=test` or `KASUWA_FAKE_CHANNELS=true`; tests reach them through the `FAKE_DRIVERS` token. Tests never call a provider.

## Realtime

`GET /api/v1/inbox/events/stream?access_token=&tenant=` (SSE) carries `message`, `message.status`, `conversation`, `presence` and `sla` events, filtered by tenant and programme. Presence (`POST /inbox/conversations/:id/presence` with `viewing`, `typing`, `left`; heartbeat every ~10 s) lives in Redis and is the basis for collision detection.

## Outbox events (workflow and webhook friendly)

`message.received`, `message.sent`, `message.status`, `conversation.assigned`, `conversation.closed`, `conversation.status_changed`, `conversation.handoff`, `conversation.sla_breached`. Workflow trigger `ext.message_received`; actions `ext.send_whatsapp_template`, `ext.send_sms`, `ext.assign_conversation`.

## Timers

`InboxTickService` (BullMQ repeatable, every 30 s, registered with `WorkerRegistry`) wakes snoozed threads, raises SLA breaches (one event per armed timer), overflows queues and drains waiting conversations. Tests call `runTenant()` directly.

## Wave 5 must wire

1. Bind `CONSENT_PORT` (W4-9), `BUSINESS_HOURS_PORT` (W4-3), `LEAD_PORT` (W4-1) and `ANSWER_BOT_PORT` (W4-3) from a global module.
2. Run `MetadataService.syncStandardObjects` for existing tenants so `conversation` and `chatMessage` appear.
3. Point the web chat widget (`apps/webchat`) `data-api` at the public API origin and add the CSP/`frame` guidance for customer sites.
4. Provide real provider credentials per tenant (nothing here talks to Meta, Twilio, Termii or Africa's Talking in tests).
