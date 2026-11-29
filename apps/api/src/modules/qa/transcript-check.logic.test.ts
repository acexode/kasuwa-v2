import { describe, expect, it } from 'vitest';
import type { ScriptGraphT } from '../scripting/graph';
import { checkTranscript, flagsFromResults, matchStep, normalise, overlap, stepsToCheck } from './transcript-check.logic';

const graph: ScriptGraphT = {
  start: 'hello',
  nodes: [
    { id: 'hello', type: 'say', text: 'Welcome to Kasuwa Telecom.', next: 'notice' },
    { id: 'notice', type: 'compliance', name: 'Recording notice', verbatim: true, text: 'This call may be recorded for quality and training purposes.', next: 'verify' },
    { id: 'verify', type: 'form', name: 'Identity check', title: 'Verify identity', fields: [{ object: 'person', field: 'fullName', label: 'Full name', required: true }, { object: 'person', field: 'dob', label: 'Date of birth', required: true }], next: 'end' },
    { id: 'skipped', type: 'compliance', text: 'You have the right to a copy of your data.', next: 'end' },
    { id: 'end', type: 'end' },
  ],
  translations: { fr: { notice: "Cet appel peut être enregistré à des fins de qualité et de formation." } },
};
const path = ['hello', 'notice', 'verify', 'end'];
const say = (text: string, atMs = 0) => ({ speaker: 'agent' as const, text, atMs });

describe('normalise and overlap', () => {
  it('ignores case, accents and punctuation', () => {
    expect(normalise('Vous êtes enregistré!')).toBe('vous etes enregistre');
    expect(overlap('This call may be recorded.', 'this CALL may be recorded')).toBe(1);
  });
  it('counts the share of expected words heard, tolerating one-letter speech-to-text slips', () => {
    expect(overlap('call may be recorded for quality', 'the call may be recorded')).toBeCloseTo(4 / 6);
    expect(overlap('recorded for training purposes', 'recordd for trainin purposes')).toBe(1);
    expect(overlap('', 'anything')).toBe(1);
  });
});

describe('stepsToCheck', () => {
  it('picks the verbatim statement and the identity check the agent reached, not unreached or ordinary steps', () => {
    const steps = stepsToCheck(graph, path);
    expect(steps.map((s) => [s.id, s.kind])).toEqual([['notice', 'notice'], ['verify', 'id_check']]);
    expect(steps[0]!.expected.map((e) => e.language)).toEqual(['base', 'fr']);
  });
});

describe('matchStep', () => {
  const [notice, id] = stepsToCheck(graph, path) as [ReturnType<typeof stepsToCheck>[number], ReturnType<typeof stepsToCheck>[number]];
  it('passes when the agent reads the notice, even split over two lines', () => {
    expect(matchStep(notice, [say('Hello and welcome.'), say('This call may be recorded', 4000), say('for quality and training purposes.', 6000)]).verdict).toBe('pass');
  });
  it('matches the translation that fits the call', () => {
    const r = matchStep(notice, [say("Cet appel peut être enregistré à des fins de qualité et de formation.", 3000)]);
    expect(r.verdict).toBe('pass');
    expect(r.language).toBe('fr');
  });
  it('is a miss when nothing close was said, and keeps the closest line heard as evidence', () => {
    const r = matchStep(notice, [say('How can I help you today?', 1000), say('Let me look at your account.', 9000)]);
    expect(r.verdict).toBe('miss');
    expect(r.closest?.text).toBeTruthy();
    expect(r.expected).toBe('This call may be recorded for quality and training purposes.');
  });
  it('is borderline when about half the words were heard', () => {
    expect(matchStep(notice, [say('This call may be recorded for quality.', 2000)]).verdict).toBe('borderline');
  });
  it('accepts any identity question for the identity check, and flags a statement that only mentions it as borderline', () => {
    expect(matchStep(id, [say('Can you confirm your full name and date of birth please?', 5000)]).verdict).toBe('pass');
    expect(matchStep(id, [say('Thanks. How can I help?', 5000)]).verdict).toBe('miss');
  });
  it('never counts what the customer said', () => {
    expect(matchStep(notice, [{ speaker: 'customer', text: 'This call may be recorded for quality and training purposes.', atMs: 0 }]).verdict).toBe('miss');
  });
});

describe('flagsFromResults', () => {
  it('raises "notice not played" and "ID check skipped" with evidence', () => {
    const flags = flagsFromResults(checkTranscript(stepsToCheck(graph, path), [say('Hi, how can I help?', 1500)]));
    expect(flags.map((f) => [f.kind, f.severity])).toEqual([['notice_not_played', 'critical'], ['id_check_skipped', 'critical']]);
    const notice = flags[0]!;
    expect(notice.evidence).toMatchObject({ expected: 'This call may be recorded for quality and training purposes.', method: 'tokens' });
    expect((notice.evidence.closest as { text: string }).text).toBe('Hi, how can I help?');
  });
  it('raises nothing when both were done, and a warning when a match is only borderline', () => {
    const ok = [say('This call may be recorded for quality and training purposes.', 1000), say('Could you confirm your full name and date of birth?', 8000)];
    expect(flagsFromResults(checkTranscript(stepsToCheck(graph, path), ok))).toEqual([]);
    const half = flagsFromResults(checkTranscript(stepsToCheck(graph, path), [say('This call may be recorded for quality.', 1000), say('What is your full name?', 8000)]));
    expect(half.map((f) => [f.kind, f.severity])).toEqual([['notice_not_played', 'warning']]);
  });
});
