// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '@/features/w24c/fixture-data';

/** GET /sales/opportunities/:id/splits -> { data }. `valid` is true when there are no splits or they total exactly 100. */
export type SplitType = 'REVENUE' | 'OVERLAY';
export type DealSplit = { id: string; memberId: string; percent: number; splitType: SplitType };
export type DealSplits = { splits: DealSplit[]; total: number; valid: boolean };
/** PUT body: the whole replacement set (the server rejects a set that does not total 100). */
export type SplitInput = { memberId: string; percent: number; splitType: SplitType };

export const totalOf = (s: { percent: number }[]) => Math.round(s.reduce((a, x) => a + x.percent * 100, 0)) / 100;
export const asSplits = (list: DealSplit[]): DealSplits => { const total = totalOf(list); return { splits: list, total, valid: list.length === 0 || total === 100 }; };

/** Two reps share a Lagos deal 70/30; seeded from the first two members the workspace has. */
export function sampleSplits(variant: FixtureVariant, memberIds: string[]): DealSplits {
  if (variant === 'empty' || memberIds.length < 2) return asSplits([]);
  return asSplits([
    { id: 'split-1', memberId: memberIds[0]!, percent: 70, splitType: 'REVENUE' },
    { id: 'split-2', memberId: memberIds[1]!, percent: 30, splitType: 'REVENUE' },
  ]);
}
