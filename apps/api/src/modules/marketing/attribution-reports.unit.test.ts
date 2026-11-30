import { describe, expect, it } from 'vitest';
import { creditFor } from './attribution.service';
import { collapseTouches, periodRange, typicalPath, type RawTouch } from './attribution-reports.service';

const t = (kind: string, ref: string, at: string, channel = 'whatsapp'): RawTouch => ({ person_id: 'p', channel, kind, ref_id: ref, label: ref, at: new Date(at) });

describe('attribution models', () => {
  it('every model hands out exactly one deal of credit', () => {
    for (const m of ['first', 'last', 'linear', 'u_shaped'] as const) for (const n of [1, 2, 3, 5]) expect(creditFor(m, n).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });

  it('u-shaped gives 40/40 to the ends and shares 20 across the middle', () => {
    expect(creditFor('u_shaped', 4)).toEqual([0.4, 0.1, 0.1, 0.4]);
    expect(creditFor('u_shaped', 2)).toEqual([0.5, 0.5]);
    expect(creditFor('u_shaped', 1)).toEqual([1]);
    expect(creditFor('u_shaped', 0)).toEqual([]);
  });

  it('collapses repeat touches of one campaign to the first, in time order', () => {
    const out = collapseTouches([t('journey', 'j', '2026-11-03'), t('form', 'f', '2026-11-01'), t('journey', 'j', '2026-11-02')]);
    expect(out.map((x) => `${x.kind}:${x.ref_id}`)).toEqual(['form:f', 'journey:j']);
    expect(+out[1]!.at).toBe(+new Date('2026-11-02'));
  });

  it('picks the most common channel run as the typical path', () => {
    expect(typicalPath([['forms', 'whatsapp', 'whatsapp', 'events'], ['forms', 'whatsapp', 'events'], ['email']])).toEqual(['forms', 'whatsapp', 'events']);
    expect(typicalPath([])).toEqual([]);
  });

  it('resolves periods to calendar quarters and rolling windows', () => {
    const now = new Date('2026-11-29T10:00:00Z');
    expect(periodRange('q0', now)).toEqual({ from: new Date('2026-10-01T00:00:00Z'), to: new Date('2027-01-01T00:00:00Z') });
    expect(periodRange('q1', now)).toEqual({ from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-10-01T00:00:00Z') });
    expect(periodRange('ytd', now).from).toEqual(new Date('2026-01-01T00:00:00Z'));
    expect(+periodRange('d30', now).to - +periodRange('d30', now).from).toBe(31 * 86_400_000);
  });
});
