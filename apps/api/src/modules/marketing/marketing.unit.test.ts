import { describe, expect, it } from 'vitest';
import { FormField } from '@kasuwa/shared';
import { parseFields, validateSubmission, utmFrom } from '../forms/form-validation';
import { embedScript, renderFormMarkup, renderLandingPage, trackerScript } from '../forms/render';
import { assignVariants, AbTestService } from './ab-tests.service';
import { creditFor, touchFromParams } from './attribution.service';
import { callingCodeOf, smsSegments } from './broadcasts.service';
import { isOptOut, DEFAULT_OPTOUT_KEYWORDS } from './optout.service';
import { decayWeight, gradeFor, ScoringService } from './scoring.service';
import { normalisePhone, primaryEmail, primaryPhone, quietHoursEnd, sendWindowOpening } from './util';
import { signLinkToken, verifyLinkToken } from './visitors.service';

describe('phones and quiet hours', () => {
  it('normalises Nigerian numbers in every common shape', () => {
    expect(normalisePhone('+234 803 123 4567')).toBe('2348031234567');
    expect(normalisePhone('08031234567', '+234')).toBe('2348031234567');
    expect(normalisePhone('2348031234567')).toBe('2348031234567');
    expect(normalisePhone('0023480312345678')).toBe('23480312345678');
    expect(normalisePhone('123')).toBeNull();
  });

  it('reads primary email and phone from composite values', () => {
    expect(primaryEmail({ primaryEmail: ' Ada@Example.com ' })).toBe('ada@example.com');
    expect(primaryEmail({ primaryEmail: 'nope' })).toBeNull();
    expect(primaryPhone({ primaryPhoneNumber: '0803 123 4567', primaryPhoneCallingCode: '+234' })).toBe('2348031234567');
  });

  it('finds the end of quiet hours, including windows that wrap midnight', () => {
    const q = { start: '21:00', end: '07:00', timeZone: 'Africa/Lagos' };
    // 22:30 Lagos (UTC+1) = 21:30 UTC
    const night = quietHoursEnd(new Date('2026-03-01T21:30:00Z'), q)!;
    expect(night.toISOString()).toBe('2026-03-02T06:00:00.000Z'); // 07:00 Lagos
    expect(quietHoursEnd(new Date('2026-03-01T12:00:00Z'), q)).toBeNull();
    // 06:30 Lagos is still quiet
    expect(quietHoursEnd(new Date('2026-03-01T05:30:00Z'), q)!.toISOString()).toBe('2026-03-01T06:00:00.000Z');
    expect(quietHoursEnd(new Date(), undefined)).toBeNull();
  });
});

describe('opt-out keywords', () => {
  it('matches English, French and Pidgin keywords, ignoring case, accents and punctuation', () => {
    for (const t of ['STOP', 'stop.', 'Stop all', 'UNSUBSCRIBE', 'Comot', 'comot am', 'COMOT AM!!', 'Arrêt', 'désabonner', 'No more']) {
      expect(isOptOut(t, DEFAULT_OPTOUT_KEYWORDS).matched, t).toBe(true);
    }
  });

  it('accepts a keyword leading a short message but not one buried in a sentence', () => {
    expect(isOptOut('STOP please', DEFAULT_OPTOUT_KEYWORDS).matched).toBe(true);
    expect(isOptOut("please don't stop the offers, I love them", DEFAULT_OPTOUT_KEYWORDS).matched).toBe(false);
    expect(isOptOut('', DEFAULT_OPTOUT_KEYWORDS).matched).toBe(false);
  });

  it('honours tenant keywords', () => {
    expect(isOptOut('Bye bye', [...DEFAULT_OPTOUT_KEYWORDS, 'bye bye']).matched).toBe(true);
  });
});

describe('lead scoring maths', () => {
  const rules = (over: Record<string, unknown>[]) => over.map((o, i) => ({ id: String(i), name: `r${i}`, kind: 'demographic' as const, condition: {}, event_type: null, points: 10, max_occurrences: null, ...o }));
  const grades = [{ grade: 'A', min: 80 }, { grade: 'B', min: 50 }, { grade: 'C', min: 0 }];

  it('halves points every half-life', () => {
    expect(decayWeight(0, 30)).toBe(1);
    expect(decayWeight(30, 30)).toBeCloseTo(0.5);
    expect(decayWeight(60, 30)).toBeCloseTo(0.25);
  });

  it('picks the highest grade met, in any order', () => {
    expect(gradeFor(85, grades)).toBe('A');
    expect(gradeFor(50, [...grades].reverse())).toBe('B');
    expect(gradeFor(-5, grades)).toBeNull();
  });

  it('adds demographic points when the filter matches and engagement points with decay and caps', () => {
    const person = { jobTitle: 'CEO', city: 'Lagos' };
    const res = ScoringService.compute(
      rules([
        { kind: 'demographic', condition: { jobTitle: { eq: 'CEO' } }, points: 30 },
        { kind: 'demographic', condition: { city: { eq: 'Abuja' } }, points: 99 },
        { kind: 'engagement', event_type: 'email_opened', points: 10, max_occurrences: 2 },
      ]),
      person,
      [{ kind: 'email_opened', ageDays: 0 }, { kind: 'email_opened', ageDays: 30 }, { kind: 'email_opened', ageDays: 60 }],
      30, grades,
    );
    // 30 + (10*1 + 10*0.5); the oldest open is beyond the cap of 2
    expect(res.score).toBe(45);
    expect(res.grade).toBe('C');
    expect(res.breakdown).toHaveLength(2);
  });

  it('never goes below zero', () => {
    const res = ScoringService.compute(rules([{ condition: {}, points: -50 }]), {}, [], 30, grades);
    expect(res.score).toBe(0);
  });
});

describe('attribution', () => {
  it('credits first, last and linear', () => {
    expect(creditFor('first', 3)).toEqual([1, 0, 0]);
    expect(creditFor('last', 3)).toEqual([0, 0, 1]);
    expect(creditFor('linear', 4)).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(creditFor('linear', 0)).toEqual([]);
  });

  it('builds a touch only when there is a campaign signal', () => {
    expect(touchFromParams({ utm_source: 'google', utm_campaign: 'q1' })).toMatchObject({ source: 'google', campaign: 'q1' });
    expect(touchFromParams({ foo: 'bar' })).toBeNull();
    expect(touchFromParams({ utm_source: '   ' })).toBeNull();
  });
});

describe('A/B tests', () => {
  it('covers every variant even for tiny test groups', () => {
    expect(assignVariants(2, [50, 50])).toEqual([0, 1]);
    expect(assignVariants(4, [50, 50])).toEqual([0, 0, 1, 1]);
    expect(new Set(assignVariants(3, [34, 33, 33]))).toEqual(new Set([0, 1, 2]));
  });

  it('picks the best rate, breaking ties by label', () => {
    const v = (id: string, label: string, sent: number, opened: number, clicked = 0) => ({ id, label, sent, opened, clicked });
    expect(AbTestService.pickBest([v('a', 'A', 100, 10), v('b', 'B', 100, 30)], 'open')).toBe('b');
    expect(AbTestService.pickBest([v('a', 'A', 100, 30, 1), v('b', 'B', 100, 10, 9)], 'click')).toBe('b');
    expect(AbTestService.pickBest([v('b', 'B', 10, 5), v('a', 'A', 10, 5)], 'open')).toBe('a');
    expect(AbTestService.pickBest([], 'open')).toBeNull();
  });
});

describe('broadcast helpers', () => {
  it('counts SMS segments for GSM and unicode text', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments('a'.repeat(306))).toBe(2);
    expect(smsSegments('ẹ'.repeat(71))).toBe(2);
    expect(smsSegments('Bonjour é')).toBe(1);
  });

  it('maps numbers to calling codes', () => {
    expect(callingCodeOf('2348031234567')).toBe('234');
    expect(callingCodeOf('27821234567')).toBe('27');
    expect(callingCodeOf('999123456789')).toBe('default');
  });
});

describe('visitor link tokens', () => {
  it('round-trips, expires and rejects tampering', () => {
    const t = signLinkToken('s3cret', 'tenant-1', 'person-1', 1_000);
    expect(verifyLinkToken('s3cret', t, 2_000)).toEqual({ t: 'tenant-1', p: 'person-1' });
    expect(verifyLinkToken('other', t, 2_000)).toBeNull();
    expect(verifyLinkToken('s3cret', `${t}x`, 2_000)).toBeNull();
    expect(verifyLinkToken('s3cret', t, 1_000 + 91 * 86_400_000)).toBeNull();
    expect(verifyLinkToken('s3cret', 'garbage', 2_000)).toBeNull();
  });
});

describe('form validation and rendering', () => {
  const fields = parseFields([
    { key: 'name', label: 'Full name', type: 'text', required: true, mapTo: 'fullName' },
    { key: 'email', label: 'Email', type: 'email', required: true, mapTo: 'email' },
    { key: 'phone', label: 'Phone', type: 'phone', mapTo: 'phone' },
    { key: 'size', label: 'Team size', type: 'select', options: ['1-10', '11-50'], mapTo: 'custom' },
    { key: 'news', label: 'Send me news by email', type: 'consent', required: false, consent: { channel: 'email', purpose: 'marketing' } },
    { key: 'terms', label: 'I accept the terms', type: 'consent', required: true, consent: { channel: 'email', purpose: 'service' } },
  ]) satisfies FormField[];

  it('maps fields, normalises phones and records granted consents', () => {
    const r = validateSubmission(fields, { name: 'Ada Obi Eze', email: 'ADA@x.com', phone: '0803 123 4567', size: '11-50', news: true, terms: 'on', rogue: 'ignored' });
    expect(r.errors).toEqual([]);
    expect(r.lead).toMatchObject({ firstName: 'Ada', lastName: 'Obi Eze', email: 'ada@x.com', phone: '2348031234567', extra: { size: '11-50' } });
    expect(r.consents.map((c) => c.purpose)).toEqual(['marketing', 'service']);
    expect(r.values).not.toHaveProperty('rogue');
  });

  it('reports required, format and option errors', () => {
    const r = validateSubmission(fields, { name: '', email: 'not-an-email', phone: '12', size: 'huge' });
    const bad = r.errors.map((e) => e.field).sort();
    expect(bad).toEqual(['email', 'name', 'phone', 'size', 'terms']);
  });

  it('keeps unticked optional consent out of the grants', () => {
    const r = validateSubmission(fields, { name: 'A B', email: 'a@b.co', terms: true });
    expect(r.consents.map((c) => c.purpose)).toEqual(['service']);
  });

  it('reads only the five UTM keys', () => {
    expect(utmFrom({ utm_source: 'x', other: 'y' }, { utm_campaign: 'c', utm_bogus: 'z' })).toEqual({ utm_source: 'x', utm_campaign: 'c' });
  });

  const pub = { name: 'F', slug: 'f', successMessage: 'ok', fields: [{ key: 'a"><img>', label: '<b>x</b>', type: 'text' as const, required: false, options: [] }] };

  it('escapes labels and keys in markup', () => {
    const html = renderFormMarkup(pub);
    expect(html).not.toContain('<b>x</b>');
    expect(html).not.toContain('<img>');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('escapes landing-page text and drops non-http image and link targets', () => {
    const html = renderLandingPage({
      title: '</title><script>alert(1)</script>',
      blocks: [
        { type: 'hero', heading: '<script>x</script>', ctaText: 'Go', ctaHref: 'javascript:alert(1)' },
        { type: 'image', url: 'javascript:alert(1)', alt: '"onerror=' },
        { type: 'text', body: 'line1\n\n<i>line2</i>' },
        { type: 'form' },
      ],
    }, pub, 'https://api.test/submit', 'NONCE');
    expect(html).not.toContain('<script>x</script>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<i>line2</i>');
    expect(html.match(/<script/g)!.length).toBe(1); // only our nonce-d script
    expect(html).toContain('nonce="NONCE"');
  });

  it('serves scripts that point at the given endpoints', () => {
    expect(embedScript(pub, 'https://api.test/submit')).toContain('https://api.test/submit');
    expect(trackerScript('https://api.test/pv')).toContain('https://api.test/pv');
  });
});

describe('sending window (W18-B)', () => {
  const w = { start: '08:00', end: '18:00', timeZone: 'Africa/Lagos', weekdaysOnly: true }; // Lagos is UTC+1 all year
  it('lets a weekday inside the window through', () => {
    expect(sendWindowOpening(new Date('2026-12-02T10:00:00Z'), w)).toBeNull(); // Wed 11:00 in Lagos
    expect(sendWindowOpening(new Date('2026-12-02T10:00:00Z'), undefined)).toBeNull();
  });
  it('waits until the window opens the same morning or the next one', () => {
    expect(sendWindowOpening(new Date('2026-12-02T05:00:00Z'), w)!.toISOString()).toBe('2026-12-02T07:00:00.000Z'); // Wed 06:00 -> 08:00 Lagos
    expect(sendWindowOpening(new Date('2026-12-02T18:30:00Z'), w)!.toISOString()).toBe('2026-12-03T07:00:00.000Z'); // Wed 19:30 -> Thu 08:00
  });
  it('skips the weekend when weekdays only, and not otherwise', () => {
    expect(sendWindowOpening(new Date('2026-12-05T10:00:00Z'), w)!.toISOString()).toBe('2026-12-07T07:00:00.000Z'); // Sat 11:00 -> Mon 08:00
    expect(sendWindowOpening(new Date('2026-12-05T10:00:00Z'), { ...w, weekdaysOnly: false })).toBeNull();
  });
  it('opens only on the chosen days, at the chosen hours, in the chosen time zone (W19-B)', () => {
    const tue_sat = { start: '09:30', end: '15:00', timeZone: 'Africa/Nairobi', days: [2, 6] }; // Nairobi is UTC+3
    expect(sendWindowOpening(new Date('2026-12-01T07:00:00Z'), tue_sat)).toBeNull(); // Tue 10:00 EAT
    expect(sendWindowOpening(new Date('2026-12-01T13:00:00Z'), tue_sat)!.toISOString()).toBe('2026-12-05T06:30:00.000Z'); // Tue 16:00 -> Sat 09:30 EAT
    expect(sendWindowOpening(new Date('2026-12-02T07:00:00Z'), tue_sat)!.toISOString()).toBe('2026-12-05T06:30:00.000Z'); // Wed is closed
    expect(sendWindowOpening(new Date('2026-12-05T07:00:00Z'), { ...tue_sat, days: [0, 1, 2, 3, 4, 5, 6] })).toBeNull();
  });
  it('days win over weekdaysOnly', () => {
    expect(sendWindowOpening(new Date('2026-12-05T10:00:00Z'), { start: '08:00', end: '18:00', timeZone: 'Africa/Lagos', weekdaysOnly: true, days: [6] })).toBeNull();
  });
});
