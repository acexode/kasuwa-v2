// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { Contest, Standing, Target } from './use-gamification-admin';

export const SAMPLE_MEMBERS = [
  { id: 'm-ngozi', name: 'Ngozi Eze' }, { id: 'm-tunde', name: 'Tunde Bakare' }, { id: 'm-fatima', name: 'Fatima Abdullahi' }, { id: 'm-emeka', name: 'Emeka Nwosu' },
];

export const SAMPLE_TARGETS: Target[] = [
  { id: 'tg-1', memberId: null, metric: 'won_amount', targetValue: 60_000_000, startsOn: '2026-12-01', endsOn: '2026-12-31' },
  { id: 'tg-2', memberId: 'm-ngozi', metric: 'won_count', targetValue: 12, startsOn: '2026-12-01', endsOn: '2026-12-31' },
  { id: 'tg-3', memberId: 'm-tunde', metric: 'pipeline_created', targetValue: 25_000_000, startsOn: '2026-10-01', endsOn: '2026-12-31' },
];

export const SAMPLE_CONTESTS: Contest[] = [
  { id: 'ct-1', name: 'Harmattan Push', metric: 'won_amount', startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-20T23:59:00Z', status: 'ACTIVE' },
  { id: 'ct-2', name: 'New Year Kick-off', metric: 'deals_created', startsAt: null, endsAt: null, status: 'DRAFT' },
  { id: 'ct-3', name: 'Q3 Closer Cup', metric: 'won_count', startsAt: '2026-09-01T00:00:00Z', endsAt: '2026-09-30T23:59:00Z', status: 'FINISHED' },
];

export const SAMPLE_STANDINGS: Record<string, Standing[]> = {
  'ct-1': [
    { rank: 1, memberId: 'm-ngozi', name: 'Ngozi Eze', value: 18_400_000 }, { rank: 2, memberId: 'm-fatima', name: 'Fatima Abdullahi', value: 15_950_000 },
    { rank: 3, memberId: 'm-tunde', name: 'Tunde Bakare', value: 12_100_000 }, { rank: 4, memberId: 'm-emeka', name: 'Emeka Nwosu', value: 7_300_000 },
  ],
  'ct-3': [{ rank: 1, memberId: 'm-tunde', name: 'Tunde Bakare', value: 14 }, { rank: 2, memberId: 'm-ngozi', name: 'Ngozi Eze', value: 11 }],
};
