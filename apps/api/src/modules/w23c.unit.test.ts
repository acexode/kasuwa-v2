import { describe, expect, it, vi } from 'vitest';
import { MonthlyMeter } from './ai/gateway/monthly-meter';
import { MetaOAuthService, type MetaConfig } from './channels/meta-oauth.service';
import { blockedDayRetry, isBlockedDay } from './marketing/send-gate';
import { SendingPolicyService, DEFAULT_SENDING } from './messaging/sending-policy.service';
import { rankInvoices, scoreInvoice } from './payments/match-suggestions';

describe('monthly AI meter', () => {
  it('lets exactly the limit through when many calls arrive at once', async () => {
    const m = new MonthlyMeter();
    const seed = async () => 0;
    const results = await Promise.all(Array.from({ length: 8 }, () => m.reserve('t', 3, 1, seed)));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
  });

  it('settles the real cost over the reservation and gives back a reservation that was not used', async () => {
    const m = new MonthlyMeter();
    await m.reserve('t', 10, 1, async () => 5);
    expect(await m.settle('t', 2.5 - 1)).toBe(7.5);
    expect(await m.settle('t', -1)).toBe(6.5);
    expect((await m.reserve('t', 7, 1, async () => 99)).used).toBe(7.5);
  });

  it('stops once the seeded month already reaches the limit', async () => {
    const m = new MonthlyMeter();
    expect(await m.reserve('t', 100, 1, async () => 100)).toMatchObject({ ok: false, used: 100 });
  });

  it('tells admins once per level and month', async () => {
    const m = new MonthlyMeter();
    expect(await m.firstTime('t', 'warning')).toBe(true);
    expect(await m.firstTime('t', 'warning')).toBe(false);
    expect(await m.firstTime('t', 'reached')).toBe(true);
    expect(await m.firstTime('other', 'warning')).toBe(true);
  });

  it('works against a shared Redis counter and seeds it once', async () => {
    const store = new Map<string, string>();
    const redis = {
      eval: vi.fn(async (_lua: string, _n: number, key: string, limit: string, reserve: string) => {
        const cur = store.get(key);
        if (cur === undefined) return [-1, '0'];
        if (Number(cur) >= Number(limit)) return [0, cur];
        store.set(key, String(Number(cur) + Number(reserve)));
        return [1, store.get(key)!];
      }),
      set: vi.fn(async (key: string, value: string, ..._rest: unknown[]) => { if (!store.has(key)) store.set(key, value); return 'OK'; }),
      exists: vi.fn(async (key: string) => (store.has(key) ? 1 : 0)),
      incrbyfloat: vi.fn(async (key: string, d: number) => { store.set(key, String(Number(store.get(key)) + d)); return store.get(key)!; }),
      del: vi.fn(async () => 1),
    };
    const m = new MonthlyMeter(redis as never);
    const seed = vi.fn(async () => 2);
    const a = await m.reserve('t', 3, 1, seed);
    const b = await m.reserve('t', 3, 1, seed);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(false);
    expect(seed).toHaveBeenCalledTimes(1);
  });
});

describe('marketing blocked days', () => {
  const tz = 'Africa/Lagos';
  it('knows weekdays and dates in the workspace time zone', () => {
    // 23:30 UTC on Friday is already Saturday in Lagos.
    expect(isBlockedDay(new Date('2026-12-04T23:30:00Z'), tz, [6], [])).toBe(true);
    expect(isBlockedDay(new Date('2026-12-04T20:00:00Z'), tz, [6], [])).toBe(false);
    expect(isBlockedDay(new Date('2026-12-25T10:00:00Z'), tz, [], ['2026-12-25'])).toBe(true);
  });

  it('returns the start of the next open day, skipping consecutive blocked days', () => {
    const next = blockedDayRetry(new Date('2026-12-05T11:00:00Z'), tz, [6, 0], []);
    expect(next?.toISOString()).toBe('2026-12-06T23:00:00.000Z');
    expect(blockedDayRetry(new Date('2026-12-09T11:00:00Z'), tz, [6, 0], [])).toBeNull();
  });

  it('never loops when every weekday is blocked', () => {
    expect(blockedDayRetry(new Date('2026-12-05T11:00:00Z'), tz, [0, 1, 2, 3, 4, 5, 6], [])).toBeNull();
  });
});

describe('payment matching: reference rule', () => {
  const inv = { id: 'i1', number: 'INV-0042', customer: 'Sahel Foods', balanceMinor: 500_000n, rememberedCompany: false };
  const pay = { amountMinor: 123n, payerName: 'Someone Else', narration: 'Payment for INV-0042', reference: null };
  it('scores the invoice number in the narration when the rule is on and ignores it when off', () => {
    expect(scoreInvoice(pay, inv).reasons.map((r) => r.code)).toContain('numberInNarration');
    expect(scoreInvoice(pay, inv, { byReference: false }).reasons.map((r) => r.code)).not.toContain('numberInNarration');
    expect(rankInvoices(pay, [inv], { byReference: false })[0]!.score).toBeLessThan(rankInvoices(pay, [inv])[0]!.score);
  });
});

describe('sending policy', () => {
  const policy = new SendingPolicyService(null as never, null as never);
  it('fills the default sender and reply-to only where the message names none', () => {
    const s = { ...DEFAULT_SENDING, defaultFromName: 'Sahel', defaultFromEmail: 'hello@sahel.example', replyTo: 'help@sahel.example' };
    expect(policy.withDefaults({}, s)).toEqual({ from: { email: 'hello@sahel.example', name: 'Sahel' }, replyTo: 'help@sahel.example' });
    expect(policy.withDefaults({ from: 'own@x.example', replyTo: 'own-reply@x.example' }, s)).toEqual({ from: 'own@x.example', replyTo: 'own-reply@x.example' });
    expect(policy.withDefaults({}, DEFAULT_SENDING)).toEqual({});
  });
});

describe('Facebook sign-in', () => {
  const cfg: MetaConfig = { appId: 'app', appSecret: 'sec', graphVersion: 'v21.0', redirectBase: 'https://api.test', webBase: 'https://app.test', stateSecret: 'state-secret' };
  const allow = { assertFlag: () => undefined };
  const make = (f: (url: string) => unknown) => new MetaOAuthService(null as never, null as never, allow as never, null as never, (async (url: string) => new Response(JSON.stringify(f(url)))) as never, cfg);
  const ctx = { tenantId: 't1', memberId: 'm1' } as never;

  it('starts with the right app, scopes and a signed state, and refuses without an app', () => {
    const { url } = make(() => ({})).start(ctx, 'MESSENGER');
    const u = new URL(url);
    expect(u.hostname).toBe('www.facebook.com');
    expect(u.searchParams.get('client_id')).toBe('app');
    expect(u.searchParams.get('redirect_uri')).toBe('https://api.test/api/v1/channels/meta/oauth/callback');
    expect(u.searchParams.get('scope')).toContain('pages_messaging');
    expect(u.searchParams.get('state')).toContain('.');
    const bare = new MetaOAuthService(null as never, null as never, allow as never, null as never, fetch as never, { ...cfg, appId: '', appSecret: '' });
    expect(bare.status()).toMatchObject({ configured: false, needs: ['META_APP_ID', 'META_APP_SECRET'] });
    expect(() => bare.start(ctx, 'WHATSAPP')).toThrow();
    try { bare.start(ctx, 'WHATSAPP'); } catch (e) { expect((e as { detail?: string }).detail).toContain('META_APP_ID'); }
  });

  it('lists WhatsApp numbers under the accounts the person shared', async () => {
    const svc = make((url) => (url.includes('/debug_token')
      ? { data: { granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['waba1'] }] } }
      : { data: [{ id: 'pn1', display_phone_number: '+234 800 000 0000', verified_name: 'Sahel Support' }] }));
    expect(await svc.assetsFor('WHATSAPP', 'tok')).toEqual([{ id: 'pn1', label: 'Sahel Support', detail: '+234 800 000 0000', wabaId: 'waba1' }]);
  });

  it('lists Pages for Messenger and linked Instagram accounts for Instagram', async () => {
    const pages = { data: [{ id: 'p1', name: 'Sahel', access_token: 'ptok', instagram_business_account: { id: 'ig1', username: 'sahel' } }, { id: 'p2', name: 'Other', access_token: 'p2tok' }] };
    const svc = make(() => pages);
    expect((await svc.assetsFor('MESSENGER', 'tok')).map((a) => a.id)).toEqual(['p1', 'p2']);
    expect(await svc.assetsFor('INSTAGRAM', 'tok')).toEqual([{ id: 'ig1', label: '@sahel', detail: 'Sahel', pageId: 'p1', pageToken: 'ptok' }]);
  });
});
