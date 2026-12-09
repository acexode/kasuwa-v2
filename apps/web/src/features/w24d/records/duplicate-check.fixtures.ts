// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { DuplicateMatchView } from './use-duplicate-check';

/** Existing records a new one can collide with; a draft matches when it contains the start of one of these names. */
export const SAMPLE_MATCHES: { stem: string; match: DuplicateMatchView }[] = [
  { stem: 'adeb', match: { id: '0b6f6a52-1f31-4d6f-9d0e-0a1c1f6a0001', label: 'Adebayo Ogunleye', score: 0.94, matchedOn: ['emails.primaryEmail', 'name.lastName'] } },
  { stem: 'okaf', match: { id: '0b6f6a52-1f31-4d6f-9d0e-0a1c1f6a0002', label: 'Okafor and Sons Trading', score: 0.91, matchedOn: ['name'] } },
  { stem: 'ibra', match: { id: '0b6f6a52-1f31-4d6f-9d0e-0a1c1f6a0003', label: 'Ibrahim Musa Stores, Kano', score: 0.88, matchedOn: ['phones.primaryPhoneNumber'] } },
];
