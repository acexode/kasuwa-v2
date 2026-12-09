// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../fixture-data';

/**
 * A locked sign-in. There is no list route yet: `POST /security/login-attempts/unlock { email }` is the only one,
 * so phase 2 needs a small additive `GET /security/login-attempts?locked=true` for this list.
 */
export type LockedSignIn = { email: string; name: string | null; failedAttempts: number; lockedUntil: string; lastIp: string | null };

const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

export const lockedSignInsFixture = (v: FixtureVariant): LockedSignIn[] => (v === 'empty' ? [] : [
  { email: 'chidi.okafor@kasuwa.test', name: 'Chidi Okafor', failedAttempts: 5, lockedUntil: inMin(11), lastIp: '102.89.34.17' },
  { email: 'temitope.adeyemi@kasuwa.test', name: 'Temitope Adeyemi', failedAttempts: 5, lockedUntil: inMin(4), lastIp: '41.58.203.9' },
  { email: 'accounts@zenithfoods.ng', name: null, failedAttempts: 8, lockedUntil: inMin(26), lastIp: '197.210.52.140' },
]);

/** Mirrors the programme and programme-member routes: GET /programmes/:id/members answers { userId, skills }. */
export type Programme = { id: string; name: string };
export type ProgrammeMember = { userId: string; skills: string[] };
/** The member directory the page uses to put a name to each userId (phase 2: GET /members/admin). */
export type DirectoryPerson = { userId: string; name: string; email: string };
/** Phase 2 needs a programme list route (none exists in the API outside the BPO portal): additive `GET /programmes`. */
export type ProgrammeData = { programmes: Programme[]; members: Record<string, ProgrammeMember[]>; directory: DirectoryPerson[] };

const dir = (userId: string, name: string, email: string): DirectoryPerson => ({ userId, name, email });

export const programmesFixture = (v: FixtureVariant): ProgrammeData => ({
  programmes: [{ id: 'prog-gtb', name: 'GTBank collections' }, { id: 'prog-mtn', name: 'MTN support desk' }, { id: 'prog-default', name: 'Default programme' }],
  directory: [
    dir('u-ada', 'Adaeze Nwosu', 'adaeze.nwosu@kasuwa.test'), dir('u-ibrahim', 'Ibrahim Musa', 'ibrahim.musa@kasuwa.test'), dir('u-funke', 'Funke Balogun', 'funke.balogun@kasuwa.test'),
    dir('u-emeka', 'Emeka Obi', 'emeka.obi@kasuwa.test'), dir('u-halima', 'Halima Yusuf', 'halima.yusuf@kasuwa.test'), dir('u-tunde', 'Tunde Bakare', 'tunde.bakare@kasuwa.test'),
  ],
  members: v === 'empty' ? {} : {
    'prog-gtb': [
      { userId: 'u-ada', skills: ['collections', 'yoruba'] }, { userId: 'u-ibrahim', skills: ['collections', 'hausa'] },
      { userId: 'u-funke', skills: ['escalations', 'yoruba', 'english'] }, { userId: 'u-emeka', skills: [] },
    ],
    'prog-mtn': [{ userId: 'u-halima', skills: ['hausa', 'data-plans'] }, { userId: 'u-tunde', skills: ['sim-swap'] }],
  },
});
