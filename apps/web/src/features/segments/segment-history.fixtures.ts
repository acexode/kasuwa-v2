// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/** One row of GET /segments/:id/history, plus the person's name, which the phase 2 hook resolves with one /records/person/query. */
export type SegmentHistoryEvent = { recordId: string; kind: 'join' | 'leave'; reason: string | null; occurredAt: string; name: string | null };

const at = (days: number, h: number) => new Date(Date.UTC(2026, 11, 9 - days, h, 20)).toISOString();

export const segmentHistoryFixture = (v: FixtureVariant): SegmentHistoryEvent[] => v === 'empty' ? [] : [
  { recordId: 'p-1', kind: 'join', reason: 'rules', occurredAt: at(0, 7), name: 'Chiamaka Eze' },
  { recordId: 'p-2', kind: 'join', reason: 'rules', occurredAt: at(0, 7), name: 'Tunde Bakare' },
  { recordId: 'p-3', kind: 'leave', reason: 'rules', occurredAt: at(1, 18), name: 'Hauwa Danjuma' },
  { recordId: 'p-4', kind: 'join', reason: 'manual', occurredAt: at(2, 9), name: 'Emeka Okafor' },
  { recordId: 'p-5', kind: 'leave', reason: 'opted_out', occurredAt: at(3, 14), name: 'Funmilayo Adeyemi' },
  { recordId: 'p-6', kind: 'join', reason: 'rules', occurredAt: at(5, 6), name: 'Ibrahim Sani' },
  { recordId: 'p-7', kind: 'join', reason: 'rules', occurredAt: at(6, 6), name: null },
];
