# Marketing automation (W4-4)

Folders: `marketing/` (journeys, scoring, attribution, A/B, broadcasts, opt-outs, events, visitor tracking, ports), `segments/`, `forms/` (forms, landing pages, public routes), `sequences/`. One Nest module: `marketing.module.ts`.

Definitions are **standard objects** served by the generic records API: `segment`, `journey`, `marketingForm`, `landingPage`, `marketingEvent`, `eventRegistration`, `sequence`. This module adds actions and runtime state on top (activate, enrol, materialise, send). Runtime tables are in `20261130040000_w44_marketing.sql`.

## Ports (wave 5 binds the real ones)

Each token is provided by a global module in wave 5; the consumers read it with `@Optional() @Inject(TOKEN)`.

| Token | File | Fallback until bound |
|---|---|---|
| `CONSENT_PORT` | `ports.ts` | **Denies** (`reason: not_configured`). Segments flag members not contactable, journeys exit contacts, broadcasts skip. Sales *email* in sequences is the one exception (see below). The UI says consent is not configured. |
| `CHANNEL_SEND_PORT` | `ports.ts` | Not configured: broadcasts refuse to start (409), WhatsApp/SMS steps stop with `channel_not_configured`. |
| `LEAD_PORT` | `ports.ts` | `FallbackLeadPort`: de-duplicate on primary email, else create a `person`. Never grants consent or assigns an owner. |
| `SCORING_PORT` | `ports.ts` | None: `GET /marketing/scoring/people/:id` returns `ai: null`. |
| `CAPTCHA_VERIFIER` | `forms/forms.service.ts` | None: a form with captcha enabled returns 503 (fails closed). |

`canContact()` answers `{ allowed, reason?, retryAt? }`; `reason: 'quiet_hours'` with `retryAt` defers the message, `dnd` stops it. Opt-out keywords (STOP, "Comot", ...) are applied by `OptOutService.handleInbound` in the same request (`POST /marketing/optouts/inbound` for the channel layer) and written to `marketing_optout`, which is checked on every send even when the consent port is unbound.

## Decisions worth knowing

- One-to-one **sales** email in a sequence is allowed while consent is unconfigured (purpose `sales`); WhatsApp/SMS and all marketing sends are not.
- Engagement (opens, clicks) is synced from `email_event` into `marketing_activity` by the `activity-sync` job; form submits and page visits are written directly. Journeys, segments and scoring read `marketing_activity`.
- Public routes (`/api/v1/public/forms|pages|track/...`) resolve the tenant from a slug or site key, serve only published content, validate against the form definition and are rate-limited per IP.
- Jobs (`marketing.workers.ts`, queue `w44-marketing`): segment refresh, journey tick, sequence tick, broadcast send, A/B decide, activity sync, score recompute.
- S5 additions: triggers `ext.marketing_form_submitted`, `ext.marketing_journey_enrolled`; actions `ext.marketing_enrol_journey`, `ext.marketing_recompute_score`.
