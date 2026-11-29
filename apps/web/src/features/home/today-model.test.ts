import { describe, expect, it } from 'vitest';
import type { Conversation } from '@/features/inbox/api';
import type { Task } from '@/features/activities/api';
import { buildFacts, closingThisWeek } from './today-facts';
import {
  applySnoozes, compactMoney, conversationsToNeeds, dealsToNeeds, isManagerRole, pickHeadline, resolveLayout, snoozeChoices, sortNeeds, sumMoney, tasksToNeeds, type DealRow, type Fact,
} from './today-model';

const tr = (k: string, v?: Record<string, string | number>) => `${k}${v ? JSON.stringify(v) : ''}`;
// Friday 27 Nov 2026, 10:00 local.
const now = new Date(2026, 10, 27, 10, 0, 0);
const time = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

const conv = (o: Partial<Conversation>): Conversation => ({
  id: 'c1', subject: 'Hi', channel: 'whatsapp', contactAddress: '+234', personId: null, personName: 'Ọláyínká', status: 'OPEN', assigneeId: null, assigneeName: null, queueId: null, queueName: null,
  handledBy: 'AGENT', priority: 'NORMAL', lastMessageAt: now.toISOString(), lastMessagePreview: 'Hello', unreadCount: 0, slaBreached: false, firstResponseDueAt: null, nextResponseDueAt: null, snoozedUntil: null, ...o,
});

describe('needs', () => {
  it('ranks breach before risk before info, then by time', () => {
    const items = conversationsToNeeds([
      conv({ id: 'a', unreadCount: 1 }),
      conv({ id: 'b', slaBreached: true }),
      conv({ id: 'c', nextResponseDueAt: new Date(now.getTime() + 30 * 60_000).toISOString() }),
    ], now, 'acme', tr);
    expect(sortNeeds(items).map((i) => [i.id, i.tone])).toEqual([['conversation:b', 'breach'], ['conversation:c', 'risk'], ['conversation:a', 'info']]);
  });

  it('skips conversations that need nothing and closed ones', () => {
    expect(conversationsToNeeds([conv({}), conv({ status: 'DONE', slaBreached: true })], now, 'acme', tr)).toEqual([]);
  });

  it('turns only tasks due today or earlier into needs', () => {
    const task = (id: string, dueAt: string | null, status: Task['status'] = 'TODO'): Task => ({ id, title: id, body: null, dueAt, status, assigneeId: null, targets: [], reminders: [], createdAt: '' });
    const out = tasksToNeeds([task('late', new Date(2026, 10, 26, 9).toISOString()), task('today', new Date(2026, 10, 27, 16).toISOString()), task('later', new Date(2026, 10, 28, 9).toISOString()), task('none', null), task('done', new Date(2026, 10, 27, 9).toISOString(), 'DONE')], now, tr, time);
    expect(out.map((i) => [i.taskId, i.tone])).toEqual([['late', 'risk'], ['today', 'info']]);
  });

  it('flags a passed close date as a breach and a rotting deal as at risk, never closed deals', () => {
    const deals = [
      { id: '1', name: 'A', stage: 'PROPOSAL', closeDate: '2026-11-25' },
      { id: '2', name: 'B', stage: 'PROPOSAL', closeDate: '2026-12-10', isRotting: true },
      { id: '3', name: 'C', stage: 'WON', closeDate: '2026-11-01', isRotting: true },
      { id: '4', name: 'D', stage: 'PROPOSAL', closeDate: '2026-12-10' },
    ] as DealRow[];
    expect(dealsToNeeds(deals, now, 'acme', tr).map((i) => [i.id, i.tone])).toEqual([['deal:1', 'breach'], ['deal:2', 'risk']]);
  });
});

describe('snooze', () => {
  it('hides snoozed and dismissed rows until the snooze ends', () => {
    const items = conversationsToNeeds([conv({ id: 'a', slaBreached: true }), conv({ id: 'b', slaBreached: true }), conv({ id: 'c', slaBreached: true })], now, 'acme', tr);
    const later = new Date(now.getTime() + 3_600_000).toISOString();
    const past = new Date(now.getTime() - 3_600_000).toISOString();
    expect(applySnoozes(items, { 'conversation:a': later, 'conversation:b': past }, new Set(['conversation:c']), now).map((i) => i.id)).toEqual(['conversation:b']);
  });

  it('offers "when they reply" only for items waiting on a customer', () => {
    expect(snoozeChoices(now, true).map((c) => c.id)).toContain('reply');
    expect(snoozeChoices(now, false).map((c) => c.id)).not.toContain('reply');
  });

  it('does not offer "later today" late in the evening, and skips Monday on a Sunday-adjacent day', () => {
    const evening = new Date(2026, 10, 27, 17, 30);
    expect(snoozeChoices(evening, false).map((c) => c.id)).not.toContain('later');
    expect(snoozeChoices(now, false).map((c) => c.id)).toEqual(['later', 'tomorrow', 'monday']);
    const sunday = new Date(2026, 10, 29, 10);
    expect(snoozeChoices(sunday, false).map((c) => c.id)).toEqual(['later', 'tomorrow']);
  });
});

describe('headline', () => {
  const f = (rank: Fact['rank'], kind: string, key = kind): Fact => ({ rank, kind, key, values: {} });
  it('leads with the highest rank and adds a different kind', () => {
    expect(pickHeadline([f(3, 'money'), f(1, 'breach'), f(2, 'risk'), f(1, 'breach', 'breach2')]).map((x) => x.key)).toEqual(['breach', 'risk']);
  });
  it('never repeats a kind in the second sentence', () => {
    expect(pickHeadline([f(3, 'money', 'a'), f(3, 'money', 'b')]).map((x) => x.key)).toEqual(['a']);
  });
  it('falls back to nothing at risk', () => {
    expect(pickHeadline([])[0]?.key).toBe('clear');
  });

  it('builds money first for a salesperson with nothing broken, linked to the deals', () => {
    const deals = [
      { id: '1', stage: 'PROPOSAL', closeDate: '2026-11-28', amount: { amountMinor: '12450000000', currencyCode: 'NGN' } },
      { id: '2', stage: 'PROPOSAL', closeDate: '2026-12-20', amount: { amountMinor: '100', currencyCode: 'NGN' } },
    ] as DealRow[];
    const facts = buildFacts({ layout: 'sales', needs: [], deals, payments: [], conversations: [], floor: null, now, tenant: 'acme', locale: 'en' });
    const lead = pickHeadline(facts)[0]!;
    expect(lead.key).toBe('closing');
    expect(lead.values).toMatchObject({ count: 1, amount: '₦124.5m' });
    expect(lead.href).toBe('/acme/objects/opportunity');
    expect(closingThisWeek(deals, now)).toHaveLength(1);
  });
});

describe('money', () => {
  it('writes compact amounts', () => {
    expect(compactMoney('7140000000', 'NGN', 'en')).toBe('₦71.4m');
    expect(compactMoney('18600000', 'NGN', 'en')).toBe('₦186k');
    expect(compactMoney('50000', 'NGN', 'en')).toBe('₦500');
  });
  it('sums one currency and ignores the rest', () => {
    expect(sumMoney([{ amount: { amountMinor: '100', currencyCode: 'NGN' } }, { amount: { amountMinor: '250', currencyCode: 'NGN' } }, { amount: { amountMinor: '999', currencyCode: 'USD' } }, { amount: null }])).toEqual({ amountMinor: '350', currencyCode: 'NGN' });
  });
});

describe('layout', () => {
  const base = { floorPowers: false, tasks: 0, conversations: 0, deals: 0, pendingPayments: 0, records: 0 };
  it('first run when the workspace is empty', () => expect(resolveLayout(base)).toBe('firstRun'));
  it('managers get the manager Home, ahead of floor powers; an override still wins', () => {
    expect(resolveLayout({ ...base, manager: true, deals: 2 })).toBe('manager');
    expect(resolveLayout({ ...base, manager: true, floorPowers: true, deals: 2 })).toBe('manager');
    expect(resolveLayout({ ...base, manager: true, deals: 2, override: 'sales' })).toBe('sales');
    expect(resolveLayout({ ...base, manager: true })).toBe('firstRun');
  });
  it('knows which roles lead a team', () => {
    expect(['Sales manager', 'Supervisor', 'Team lead'].map(isManagerRole)).toEqual([true, true, true]);
    expect(['Sales rep', 'Agent', null, undefined].map(isManagerRole)).toEqual([false, false, false, false]);
  });
  it('floor for supervisors, shift for a queue, shop for payment links, sales otherwise', () => {
    expect(resolveLayout({ ...base, floorPowers: true, conversations: 2 })).toBe('floor');
    expect(resolveLayout({ ...base, conversations: 2 })).toBe('shift');
    expect(resolveLayout({ ...base, pendingPayments: 1 })).toBe('shop');
    expect(resolveLayout({ ...base, deals: 3, conversations: 2 })).toBe('sales');
  });
  it('an admin who sells (every permission, open deals) gets the sales Home, not the floor', () => {
    expect(resolveLayout({ ...base, floorPowers: true, deals: 5, conversations: 2 })).toBe('sales');
  });
  it('honours a stored override', () => expect(resolveLayout({ ...base, override: 'shop' })).toBe('shop'));
});
