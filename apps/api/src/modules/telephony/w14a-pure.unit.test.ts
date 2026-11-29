import { describe, expect, it } from 'vitest';
import { languageCoverage } from '../scripting/scripting.service';
import { ScriptGraph, renderTemplate, validateGraph } from '../scripting/graph';
import { resultOf, rangeBounds, OverviewQuery } from './calls-overview.service';
import { IvrConfig, emptyIvr, keyLabelFor } from './cc-queues.service';

describe('call result', () => {
  const base = { direction: 'INBOUND', status: 'ENDED', answered_at: null as string | null, disposition_code: null as string | null };
  it('reads answered, missed, voicemail and no answer from the call', () => {
    expect(resultOf({ ...base, answered_at: '2026-11-29T10:00:00Z' })).toBe('ANSWERED');
    expect(resultOf({ ...base, status: 'MISSED' })).toBe('MISSED');
    expect(resultOf({ ...base, status: 'MISSED', disposition_code: 'VOICEMAIL' })).toBe('VOICEMAIL');
    expect(resultOf({ ...base, direction: 'OUTBOUND', status: 'ENDED' })).toBe('NO_ANSWER');
    expect(resultOf({ ...base, status: 'RINGING' })).toBe('RINGING');
  });
  it('builds period bounds from constants and validates the query', () => {
    for (const r of ['today', 'yesterday', '7d', '30d'] as const) expect(rangeBounds(r).fromSql).toContain('Africa/Lagos');
    expect(OverviewQuery.parse({}).range).toBe('today');
    expect(OverviewQuery.safeParse({ range: "today'; drop table x" }).success).toBe(false);
    expect(OverviewQuery.safeParse({ agent: 'not-a-uuid' }).success).toBe(false);
  });
});

describe('caller journey config', () => {
  it('fills the defaults and finds where a queue sits in the menu', () => {
    const cfg = IvrConfig.parse({
      keys: [
        { key: '1', name: 'Billing', action: 'QUEUE', queueId: '00000000-0000-4000-8000-000000000001' },
        { key: '2', name: 'Network', action: 'MENU', submenu: { name: 'Network', keys: [{ key: '1', name: 'Dropping', action: 'QUEUE', queueId: '00000000-0000-4000-8000-000000000002' }] } },
      ],
    });
    expect(cfg.noKey).toEqual({ afterSeconds: 8, times: 2, then: 'ANY_AGENT' });
    expect(emptyIvr().keys).toEqual([]);
    expect(keyLabelFor(cfg, { id: '00000000-0000-4000-8000-000000000001', menu_key: null })).toEqual({ key: '1', sub: 'Billing', via: null });
    expect(keyLabelFor(cfg, { id: '00000000-0000-4000-8000-000000000002', menu_key: null })).toEqual({ key: '2', sub: null, via: '1' });
    expect(keyLabelFor(cfg, { id: 'x', menu_key: '0' })).toEqual({ key: '0', sub: null, via: null });
    expect(keyLabelFor(cfg, { id: 'x', menu_key: null })).toBeNull();
    expect(IvrConfig.safeParse({ keys: [{ key: '12', name: 'x', action: 'QUEUE' }] }).success).toBe(false);
  });
});

describe('script graph additions', () => {
  const g = () => ScriptGraph.parse({
    start: 'a',
    nodes: [
      { id: 'a', type: 'say', name: 'Hello', verbatim: true, text: 'Hi {customer.first}', next: 'c' },
      { id: 'c', type: 'consent', text: 'May I record this?', next: 'cb' },
      { id: 'cb', type: 'callback', next: 't' },
      { id: 't', type: 'transfer', target: 'Fraud desk' },
    ],
    translations: { ha: { a: 'Sannu' } },
  });
  it('accepts consent, callback and transfer, and a transfer ends the script', () => {
    expect(validateGraph(g())).toEqual([]);
  });
  it('allows a half-written draft to parse but blocks publishing it', () => {
    const draft = ScriptGraph.parse({ start: 'a', nodes: [{ id: 'a', type: 'say', text: '', next: 'f' }, { id: 'f', type: 'form', title: '', fields: [], next: 'b' }, { id: 'b', type: 'branch', variable: 'v', cases: [] }, { id: 't', type: 'transfer', target: '' }] });
    const msgs = validateGraph(draft).map((i) => i.message);
    expect(msgs).toContain('Has no text to read');
    expect(msgs).toContain('Needs at least one field');
    expect(msgs).toContain('Needs at least one case');
    expect(msgs).toContain('Needs a queue or person to transfer to');
  });
  it('renders single-brace names as well as double', () => {
    expect(renderTemplate('Hi {customer.first} / {{agent.first}} / {missing.x}.', { customer: { first: 'Ada' }, agent: { first: 'Bayo' } })).toBe('Hi Ada / Bayo / .');
  });
  it('reports how much of each translation is written', () => {
    expect(languageCoverage(g())).toEqual([{ code: 'en', pct: 100 }, { code: 'ha', pct: 50 }]);
    expect(languageCoverage(null)).toEqual([]);
  });
});
