// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/**
 * GET /marketing/journeys/:id/enrolments rows (without `history`), plus what the phase 2 hook adds from data the page already loads:
 * the person's name and the label of the step `currentStep` points at.
 */
export type JourneyPerson = {
  id: string; personId: string; status: 'active' | 'completed' | 'goal_reached' | 'exited'; currentStep: string | null; nextRunAt: string | null;
  exitReason: string | null; enteredAt: string; finishedAt: string | null; version: number; personName: string; stepLabel: string | null;
};

const at = (d: number, h: number) => new Date(Date.UTC(2026, 11, 9 + d, h, 0)).toISOString();

export const journeyPeopleFixture = (v: FixtureVariant): JourneyPerson[] => v === 'empty' ? [] : [
  { id: 'je-1', personId: 'p-1', status: 'active', currentStep: 's-2', nextRunAt: at(1, 9), exitReason: null, enteredAt: at(-4, 8), finishedAt: null, version: 2, personName: 'Chiamaka Eze', stepLabel: 'Wait 2 days' },
  { id: 'je-2', personId: 'p-2', status: 'active', currentStep: 's-3', nextRunAt: at(0, 14), exitReason: null, enteredAt: at(-6, 8), finishedAt: null, version: 2, personName: 'Tunde Bakare', stepLabel: 'WhatsApp: restock reminder' },
  { id: 'je-3', personId: 'p-3', status: 'active', currentStep: 's-1', nextRunAt: at(0, 10), exitReason: null, enteredAt: at(-1, 8), finishedAt: null, version: 2, personName: 'Hauwa Danjuma', stepLabel: 'Email: welcome' },
  { id: 'je-4', personId: 'p-4', status: 'goal_reached', currentStep: null, nextRunAt: null, exitReason: 'goal', enteredAt: at(-12, 8), finishedAt: at(-7, 12), version: 1, personName: 'Emeka Okafor', stepLabel: null },
  { id: 'je-5', personId: 'p-5', status: 'exited', currentStep: null, nextRunAt: null, exitReason: 'manual', enteredAt: at(-15, 8), finishedAt: at(-11, 15), version: 1, personName: 'Funmilayo Adeyemi', stepLabel: null },
];
