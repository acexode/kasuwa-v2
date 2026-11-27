import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { FormsService } from '../../src/modules/forms/forms.service';
import { AbTestService } from '../../src/modules/marketing/ab-tests.service';
import { BroadcastsService } from '../../src/modules/marketing/broadcasts.service';
import { JourneysService } from '../../src/modules/marketing/journeys.service';
import { OptOutService } from '../../src/modules/marketing/optout.service';
import type { ChannelMessage, ChannelSendPort, ConsentDecision, ConsentPort } from '../../src/modules/marketing/ports';
import { SegmentsService } from '../../src/modules/segments/segments.service';
import { SequencesService } from '../../src/modules/sequences/sequences.service';
import type { api } from '../helpers/app';

/** A configurable consent port: `decide` runs for every canContact; `recorded` collects ledger writes. */
export class FakeConsent implements ConsentPort {
  configured = true;
  decide: (q: { personId: string; channel: string; purpose: string }) => ConsentDecision = () => ({ allowed: true });
  recorded: { personId: string; channel: string; purpose: string; granted: boolean; source: string }[] = [];
  canContact(_tx: unknown, _tenant: string, q: { personId: string; channel: string; purpose: string }): Promise<ConsentDecision> {
    return Promise.resolve(this.decide(q));
  }
  record(_tx: unknown, _tenant: string, e: { personId: string; channel: string; purpose: string; granted: boolean; source: string }): Promise<void> {
    this.recorded.push(e);
    return Promise.resolve();
  }
}

export class FakeChannel implements ChannelSendPort {
  configured = true;
  sent: ChannelMessage[] = [];
  failFor = new Set<string>();
  send(_tenant: string, m: ChannelMessage): Promise<{ messageId: string }> {
    if (this.failFor.has(m.to)) return Promise.reject(new Error('provider rejected'));
    this.sent.push(m);
    return Promise.resolve({ messageId: `wamid.${this.sent.length}` });
  }
}

type Bindable = { consentPort?: ConsentPort; channelPort?: ChannelSendPort };

/** Binds (or, with undefined, unbinds) fake ports on every service that consumes them, the way wave 5 binds the real ones. */
export function bindPorts(app: NestExpressApplication, ports: { consent?: ConsentPort; channel?: ChannelSendPort }): void {
  for (const cls of [SegmentsService, JourneysService, SequencesService, BroadcastsService, OptOutService, FormsService, AbTestService]) {
    let svc: unknown;
    try { svc = app.get(cls as never); } catch { continue; }
    const b = svc as Bindable;
    if ('consentPort' in b || cls === SegmentsService) b.consentPort = ports.consent;
    if ('channelPort' in b) b.channelPort = ports.channel;
  }
}

export const sys = (tenantId: string) => systemContext(tenantId);

type Client = ReturnType<typeof api>;

export async function mkPerson(A: Client, o: { first: string; last?: string; email?: string; phone?: string; jobTitle?: string; city?: string; companyId?: string }): Promise<string> {
  const r = await A.post('/records/person', {
    name: { firstName: o.first, lastName: o.last ?? 'Tester' },
    ...(o.email ? { emails: { primaryEmail: o.email, additionalEmails: [] } } : {}),
    ...(o.phone ? { phones: { primaryPhoneNumber: o.phone, primaryPhoneCallingCode: '+234', additionalPhones: [] } } : {}),
    ...(o.jobTitle ? { jobTitle: o.jobTitle } : {}),
    ...(o.city ? { city: o.city } : {}),
    ...(o.companyId ? { companyId: o.companyId } : {}),
  });
  if (r.status !== 201) throw new Error(`person create failed: ${JSON.stringify(r.body)}`);
  return r.body.data.id as string;
}

export const q = <T>(app: NestExpressApplication, tenantId: string, fn: Parameters<DbService['withTenantTx']>[1]) => app.get(DbService).withTenantTx(sys(tenantId), fn) as Promise<T>;
export const exec = (app: NestExpressApplication, tenantId: string, query: ReturnType<typeof sql>) => app.get(DbService).withTenantTx(sys(tenantId), (tx) => tx.execute(query));
