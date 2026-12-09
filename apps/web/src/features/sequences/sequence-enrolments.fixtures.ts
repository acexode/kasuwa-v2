// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/** GET /sequences/:id/enrolments rows, plus the person's name and company (phase 2 takes them from /marketing/sequences/:id/detail, which already lists people by personId). */
export type SequenceEnrolment = {
  id: string; personId: string; status: 'active' | 'replied' | 'completed' | 'stopped'; stepIndex: number; nextDueAt: string | null;
  stopReason: string | null; enrolledAt: string; finishedAt: string | null; personName: string; company: string | null;
};
/** GET /sequences/:id/stats */
export type SequenceStats = { enrolled: number; active: number; replied: number; completed: number; stopped: number };
export type SequenceEnrolmentData = { enrolments: SequenceEnrolment[]; stats: SequenceStats };

const day = (d: number, h = 9) => new Date(Date.UTC(2026, 11, 9 + d, h, 0)).toISOString();

export const sequenceEnrolmentsFixture = (v: FixtureVariant): SequenceEnrolmentData => v === 'empty'
  ? { enrolments: [], stats: { enrolled: 0, active: 0, replied: 0, completed: 0, stopped: 0 } }
  : {
      enrolments: [
        { id: 'en-1', personId: 'p-1', status: 'active', stepIndex: 1, nextDueAt: day(1), stopReason: null, enrolledAt: day(-3), finishedAt: null, personName: 'Chiamaka Eze', company: 'Eze Provisions Ltd' },
        { id: 'en-2', personId: 'p-2', status: 'active', stepIndex: 2, nextDueAt: day(0, 15), stopReason: null, enrolledAt: day(-6), finishedAt: null, personName: 'Tunde Bakare', company: 'Bakare Logistics' },
        { id: 'en-3', personId: 'p-3', status: 'replied', stepIndex: 1, nextDueAt: null, stopReason: 'reply', enrolledAt: day(-8), finishedAt: day(-5, 11), personName: 'Hauwa Danjuma', company: 'Danjuma Agro Foods' },
        { id: 'en-4', personId: 'p-4', status: 'stopped', stepIndex: 2, nextDueAt: null, stopReason: 'manual', enrolledAt: day(-12), finishedAt: day(-9, 16), personName: 'Emeka Okafor', company: 'Okafor & Sons Trading' },
        { id: 'en-5', personId: 'p-5', status: 'completed', stepIndex: 4, nextDueAt: null, stopReason: null, enrolledAt: day(-20), finishedAt: day(-6, 10), personName: 'Funmilayo Adeyemi', company: 'Adeyemi Pharmacy' },
        { id: 'en-6', personId: 'p-6', status: 'stopped', stepIndex: 1, nextDueAt: null, stopReason: 'deal_closed', enrolledAt: day(-14), finishedAt: day(-10, 13), personName: 'Ibrahim Sani', company: null },
      ],
      stats: { enrolled: 42, active: 19, replied: 9, completed: 8, stopped: 6 },
    };
