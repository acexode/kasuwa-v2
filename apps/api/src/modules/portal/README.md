# Portals and collaboration (W4-8)

Four modules: `portal` (framework, customer self-service, BPO client portal), `partners`, `community`, `chatops`.

## Security model

- Portal users are **not** tenant members. They live in `portal_user` and sign in with an opaque token `kpt_<tenant>_<secret>` (hash stored in `portal_session`). The member JWT strategy rejects it (401) and `PortalGuard` rejects member JWTs, so neither token works on the other API.
- `PortalGuard` resolves the session live on every request (role, programmes and status changes apply at once). `@PortalRoute({ kind?, perms? })` on a controller, `@PortalRequire(...)` per method.
- Actor type `portal` has **no** object access in `PermissionService` (only `system` is full access). Portal code scopes every query by the caller's own `company_id`, `partner_id` or `programme_ids` taken from the portal user row, never from the request.
- Customer data comes from ports, always called with a `PortalScope` built from the user row; results are filtered again here (defence in depth).
- Public routes live under `/portal/public/:tenant/:portal/...` (sign-in, invitation, OTP, SSO exchange, public KB and forum reads) and `/chatops/*` (signature-authenticated).

## Ports

| Port | Role | File |
|---|---|---|
| `SERVICE_PORTAL_PORT` (W4-3) | consumed: tickets, KB, answer bot, CSAT | `ports.ts` |
| `LEAD_PORT` (W4-1) | consumed: partner referrals | `ports.ts` |
| `PRICING_PORT` (W4-2) | consumed: quote summaries on partner opportunities | `ports.ts` |
| `BPO_PORTAL_PORT` | consumed: SLA dashboard, reports (CSV and PDF on demand), tickets, usage statement, script approval, recordings with 5-minute signed playback links, QA. All sections are bound in `wiring/port-adapters.ts` (`BpoPortalAdapter`); a missing method still shows "not available" | `ports.ts` |
| `PORTAL_MAIL_PORT` | consumed: invitations, OTP, reset links (log driver by default) | `ports.ts` |

Unbound ports answer `meta.available: false` (reads) or 503 `not-available` (writes). Bind a port by providing its token from any module (wave 5 wiring).

Provided: `ChatOpsService.notify(tenantId, eventType, message, opts)` for any module that wants chat delivery, `LeadDistributionService.distribute(tenantId, lead)` for partner lead routing, `DealRegistrationService`.

## Background jobs

`PartnersScheduler` (every 5 min, via `WorkerRegistry`) expires deal protection windows and unanswered lead offers; `ChatOpsEvents` forwards `mention` notifications to chat every 20 s. Both are also callable directly (`POST /partners/maintenance`, `forwardMentions`).
