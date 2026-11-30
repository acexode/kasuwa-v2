import { describe, expect, it } from 'vitest';
import { callRef, deriveFlags, orderFlags } from './review.logic';

describe('deriveFlags', () => {
  it('finds the longest silence of 30 s or more and says where it began', () => {
    const f = deriveFlags([{ speaker: 'agent', text: 'a', atMs: 0 }, { speaker: 'customer', text: 'b', atMs: 10_000 }, { speaker: 'agent', text: 'c', atMs: 58_000 }], null);
    expect(f).toEqual([{ kind: 'long_silence', severity: 'warning', atMs: 10_000, value: 48 }]);
  });
  it('uses the workspace threshold: 45 s is quiet at 60 s, long at 40 s and at the 30 s default', () => {
    const lines = [{ speaker: 'agent' as const, text: 'a', atMs: 0 }, { speaker: 'agent' as const, text: 'b', atMs: 45_000 }];
    expect(deriveFlags(lines, null, 60_000)).toEqual([]);
    expect(deriveFlags(lines, null, 40_000)).toHaveLength(1);
    expect(deriveFlags(lines, null)).toHaveLength(1);
    expect(deriveFlags(lines, null, 45_000)).toHaveLength(1); // exactly the threshold counts
  });
  it('ignores short gaps and untimed lines', () => {
    expect(deriveFlags([{ speaker: 'agent', text: 'a', atMs: 0 }, { speaker: 'customer', text: 'b', atMs: 20_000 }, { speaker: 'agent', text: 'c' }], null)).toEqual([]);
  });
  it('flags a supervisor request from the customer only', () => {
    expect(deriveFlags([{ speaker: 'agent', text: 'I can get a supervisor' }], null)).toEqual([]);
    expect(deriveFlags([{ speaker: 'customer', text: 'Let me speak to your Supervisor', atMs: 5000 }], null)).toEqual([{ kind: 'supervisor_request', severity: 'warning', atMs: 5000, value: null }]);
  });
  it('flags a low CSAT answer', () => {
    expect(deriveFlags([], 1)).toEqual([{ kind: 'low_csat', severity: 'critical', atMs: null, value: 1 }]);
    expect(deriveFlags([], 4)).toEqual([]);
  });
});

describe('orderFlags and callRef', () => {
  it('puts critical flags first', () => {
    const o = orderFlags([{ kind: 'sampled', severity: 'info', atMs: null, value: null }, { kind: 'low_csat', severity: 'critical', atMs: null, value: 1 }]);
    expect(o.map((f) => f.kind)).toEqual(['low_csat', 'sampled']);
  });
  it('builds a short reference', () => {
    expect(callRef('8f2a1c3e-0000-4000-8000-000000000000')).toBe('CL-8F2A');
  });
});
