import { describe, expect, it } from 'vitest';
import type { Tx } from '../../core/db/db.service';
import { SegmentsService } from './segments.service';
import type { ConsentPort } from '../marketing/ports';

/** Three people: Ada is fully reachable, Bayo withdrew on WhatsApp, Chi has no consent and is on the DND list for SMS. */
const WHY: Record<string, Partial<Record<'whatsapp' | 'sms' | 'email', string>>> = {
  ada: {}, bayo: { whatsapp: 'consent_withdrawn' }, chi: { whatsapp: 'no_consent', sms: 'dnd' },
};
const consent: ConsentPort = {
  configured: true,
  canContact: (_tx, _tenant, q) => Promise.resolve(WHY[q.personId]?.[q.channel] ? { allowed: false, reason: WHY[q.personId]![q.channel] } : { allowed: true }),
  record: () => Promise.resolve(),
};

// Members of each rule group, keyed by the field its filter mentions.
const GROUP_MEMBERS: Record<string, string[]> = { city: ['ada', 'bayo'], jobTitle: ['bayo', 'chi'] };
const records = {
  list: (_tx: unknown, _ctx: unknown, _object: string, q: { filter?: Record<string, unknown> }) => {
    const f = (q.filter as { and?: Record<string, unknown>[] } | undefined)?.and?.[0] ?? q.filter ?? {};
    const key = Object.keys(f)[0];
    return Promise.resolve({ data: (GROUP_MEMBERS[key ?? ''] ?? ['ada', 'bayo', 'chi']).map((id) => ({ id })), pageInfo: { hasNextPage: false, endCursor: null } });
  },
};
const svc = new SegmentsService({} as never, records as never, {} as never, consent);
const tx = {} as Tx;

describe('segment groups', () => {
  it('a record belongs to the segment when any group matches, and only once', async () => {
    const ids = await svc.resolve(tx, { tenantId: 't' } as never, 'person', { groups: [{ filter: { city: { eq: 'Lagos' } } }, { filter: { jobTitle: { contains: 'Chief' } } }] });
    expect(ids.sort()).toEqual(['ada', 'bayo', 'chi']);
  });

  it('keeps the older single-group rules working', async () => {
    const ids = await svc.resolve(tx, { tenantId: 't' } as never, 'person', { filter: { city: { eq: 'Lagos' } } });
    expect(ids.sort()).toEqual(['ada', 'bayo']);
  });

  it('refuses engagement conditions on leads', async () => {
    const err = await svc.resolve(tx, { tenantId: 't' } as never, 'lead', { groups: [{ activity: [{ kind: 'email_opened' }] }] }).catch((e: unknown) => e);
    expect(JSON.stringify((err as { response?: unknown }).response ?? err)).toMatch(/Engagement/);
  });
});

describe('reach per channel', () => {
  it('counts who can be messaged on each channel and keeps the consent module’s reason for the rest', async () => {
    const r = await svc.reachOf(tx, 't', 'person', ['ada', 'bayo', 'chi']);
    expect(r.sampled).toBe(false);
    expect(r.channels.whatsapp).toEqual({ reachable: 1, reasons: { consent_withdrawn: 1, no_consent: 1 } });
    expect(r.channels.sms).toEqual({ reachable: 2, reasons: { dnd: 1 } });
    expect(r.channels.email).toEqual({ reachable: 3, reasons: {} });
  });

  it('samples large segments and scales the counts back up', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => (Math.floor(i / 10) % 2 === 0 ? 'ada' : 'bayo'));
    const r = await svc.reachOf(tx, 't', 'person', many, undefined, 100);
    expect(r.sampled).toBe(true);
    expect(r.total).toBe(1000);
    expect(r.channels.whatsapp.reachable).toBe(500);
    expect(r.channels.whatsapp.reasons.consent_withdrawn).toBe(500);
  });

  it('reuses the exact flags it was given for the segment’s own channel', async () => {
    const flags = new Map<string, string | null>([['ada', null], ['bayo', 'no_consent']]);
    const r = await svc.reachOf(tx, 't', 'person', ['ada', 'bayo'], { channel: 'whatsapp', flags });
    expect(r.channels.whatsapp).toEqual({ reachable: 1, reasons: { no_consent: 1 } });
  });
});
