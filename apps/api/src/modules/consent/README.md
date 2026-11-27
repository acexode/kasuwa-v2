# consent (W4-9): `CONSENT_PORT`

Consent ledger, communication preferences, DND list and quiet hours. Consumers: W4-4 (campaigns), W4-5 (channels), W4-6 (telephony).

## Using the port

```ts
import { CONSENT_PORT, DENY_ALL_CONSENT, type ConsentPort } from '../consent/consent.port';

@Injectable()
class Sender {
  private readonly consent: ConsentPort;
  constructor(@Optional() @Inject(CONSENT_PORT) consent?: ConsentPort) {
    this.consent = consent ?? DENY_ALL_CONSENT; // fail closed until the real service is bound
  }
  async send(personId: string, ctx: RequestContext) {
    const d = await this.consent.canContact(personId, 'SMS', 'marketing', { ctx });
    if (!d.allowed) return { skipped: d.reason, retryAt: d.retryAt }; // retryAt only for quiet_hours
    // d.address is the number the checks passed on
  }
}
```

`canContact(personId, channel, purpose, opts?)` returns `{ allowed, reason, message, retryAt?, address? }`.

| Option | Meaning |
|---|---|
| `ctx` / `tenantId` | Tenant to check. Falls back to the ambient request context. Workers pass `systemContext(tenantId)`. |
| `tx` | Reuse an open tenant transaction. |
| `address` | Check one address instead of every address on the person. |
| `at` | Evaluate at another time (scheduling, tests). |

- `channel`: `EMAIL | SMS | WHATSAPP | VOICE | PUSH`. `purpose`: `marketing | service | transactional`.
- Reasons: `allowed, person_not_found, no_address, no_consent, consent_withdrawn, consent_expired, channel_disabled, dnd, suppressed, quiet_hours`.
- It never throws: any failure becomes `allowed: false`.
- Also on the port: `isDnd(phone)` and `quietHours(numberOrCountry, { at })`.

## Decision order

1. Person must exist (not erased or in the trash).
2. Consent ledger: the newest row for the same purpose and the channel (or `ALL`) decides. Withdrawn or refused blocks every purpose. In **opt-in mode** (per tenant, default on, POPIA s.69) marketing also needs an unexpired `GRANTED` row with lawful basis `CONSENT`.
3. Contact's channel preferences (not for `transactional`).
4. Address checks, passing if any address passes:
   - email: `email_suppression` blocks everything except `transactional` unsubscribes (bounces and complaints block all);
   - phone channels: DND list (`dnd_entry`, E.164) and quiet hours, both skipped for `transactional`. Quiet hours default 08:00-20:00 in the country of the number, overridable per country in `compliance_settings.quiet_hours`.

Encrypted `person.emails` / `person.phones` are decrypted internally for the check.

## Data

Standard objects (generic records API, views, permissions work): `consentRecord`, `dndEntry`. Tables: `communication_preference`, `compliance_settings`. Routes: `/consent/*` (see OpenAPI). `POST /records/dndEntry` is normalised to E.164 by a write hook.

The NCC registry API is a stub (`NCC_API_DRIVER_STUB`); upload the registry CSV to `POST /consent/dnd/import`.
