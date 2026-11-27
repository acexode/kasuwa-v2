import { describe, expect, it } from 'vitest';
import type { FieldMeta, ObjectMeta } from '../../core/metadata/metadata.types';
import { blindTerms, isCiphertext, isEncryptedField } from '../../core/crypto/field-encryption.service';
import { CertificateService, canonicalJson } from './certificate.service';
import { buildAnonymisePatch } from './anonymise';
import { DPA_TEMPLATES, DPIA_TEMPLATES, dpiaRisk, renderDpa } from './dpa.templates';
import { clockState, dsarDueAt } from '../privacy/dsar-clock';
import { emailsOf, normaliseE164, phonesOf, countryOf } from '../consent/phone';
import { checkQuietHours, windowFor } from '../consent/quiet-hours';
import { DENY_ALL_CONSENT } from '../consent/consent.port';

describe('E.164 normalisation', () => {
  it('normalises Nigerian numbers from every common format', () => {
    for (const raw of ['08031234567', '+234 803 123 4567', '2348031234567', '0803-123-4567', '(0803) 123 4567', '002348031234567', '8031234567']) {
      expect(normaliseE164(raw)?.e164, raw).toBe('+2348031234567');
    }
  });
  it('keeps foreign numbers and infers the country', () => {
    expect(normaliseE164('+254 712 345 678')).toEqual({ e164: '+254712345678', country: 'KE' });
    expect(normaliseE164('0712345678', 'KE')?.e164).toBe('+254712345678');
    expect(normaliseE164('+27 82 123 4567')?.country).toBe('ZA');
    expect(countryOf('+233201234567')).toBe('GH');
  });
  it('rejects junk', () => {
    for (const raw of ['', 'abc', '123', '+0123456789', null, undefined]) expect(normaliseE164(raw as string)).toBeNull();
  });
  it('extracts phones and emails from field values', () => {
    expect(phonesOf({ primaryPhoneNumber: '803 123 4567', primaryPhoneCallingCode: '+234', additionalPhones: [{ number: '0812 000 1111' }] })).toEqual(['+2348031234567', '+2348120001111']);
    expect(emailsOf({ primaryEmail: 'A@X.com', additionalEmails: ['b@x.com'] })).toEqual(['a@x.com', 'b@x.com']);
    expect(phonesOf(null)).toEqual([]);
  });
});

describe('quiet hours', () => {
  const lagos = windowFor('NG', {}, 'UTC');
  it('defaults to 08:00-20:00 local time in the country time zone', () => {
    expect(lagos).toEqual({ start: '08:00', end: '20:00', timeZone: 'Africa/Lagos' });
    // 06:30 UTC = 07:30 Lagos (UTC+1): quiet, opens in 30 minutes
    const q = checkQuietHours(new Date('2026-03-10T06:30:00Z'), lagos);
    expect(q.inQuietHours).toBe(true);
    expect(q.nextAllowedAt?.toISOString()).toBe('2026-03-10T07:00:00.000Z');
    expect(checkQuietHours(new Date('2026-03-10T07:00:00Z'), lagos).inQuietHours).toBe(false);
    expect(checkQuietHours(new Date('2026-03-10T18:59:00Z'), lagos).inQuietHours).toBe(false);
  });
  it('rolls to the next morning after closing time', () => {
    const q = checkQuietHours(new Date('2026-03-10T19:00:00Z'), lagos); // 20:00 Lagos
    expect(q.inQuietHours).toBe(true);
    expect(q.nextAllowedAt?.toISOString()).toBe('2026-03-11T07:00:00.000Z');
  });
  it('honours tenant overrides per country and wildcard', () => {
    const w = windowFor('KE', { KE: { start: '09:00', end: '17:00' }, '*': { end: '21:00' } }, 'UTC');
    expect(w).toEqual({ start: '09:00', end: '17:00', timeZone: 'Africa/Nairobi' });
    expect(windowFor('NG', { '*': { end: '21:00' } }, 'UTC').end).toBe('21:00');
    expect(windowFor('NG', { NG: { start: 'bad' } }, 'UTC').start).toBe('08:00');
  });
  it('handles windows that span midnight and unknown countries', () => {
    const night = { start: '22:00', end: '06:00', timeZone: 'UTC' };
    expect(checkQuietHours(new Date('2026-03-10T23:00:00Z'), night).inQuietHours).toBe(false);
    expect(checkQuietHours(new Date('2026-03-10T12:00:00Z'), night).inQuietHours).toBe(true);
    expect(windowFor(null, {}, 'Africa/Lagos').timeZone).toBe('Africa/Lagos');
  });
});

describe('consent port fallback', () => {
  it('denies everything', async () => {
    expect((await DENY_ALL_CONSENT.canContact('x', 'SMS', 'marketing')).allowed).toBe(false);
    expect(await DENY_ALL_CONSENT.isDnd('+2348031234567')).toBe(true);
  });
});

describe('DSAR clock', () => {
  const received = new Date('2026-01-01T00:00:00Z');
  it('uses the regime defaults and tenant overrides', () => {
    expect(dsarDueAt(received, 'NDPA', 'ACCESS').toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(dsarDueAt(received, 'KENYA_DPA', 'ERASURE').toISOString()).toBe('2026-01-15T00:00:00.000Z');
    expect(dsarDueAt(received, 'NDPA', 'ACCESS', { ACCESS: 10 }).toISOString()).toBe('2026-01-11T00:00:00.000Z');
    expect(dsarDueAt(received, 'NDPA', 'ACCESS', { ACCESS: 10, 'NDPA.ACCESS': 5 }).toISOString()).toBe('2026-01-06T00:00:00.000Z');
  });
  it('reports clock state', () => {
    const due = new Date('2026-01-10T00:00:00Z');
    expect(clockState(due, 'IN_PROGRESS', new Date('2026-01-01T00:00:00Z'))).toBe('on_track');
    expect(clockState(due, 'IN_PROGRESS', new Date('2026-01-08T00:00:00Z'))).toBe('due_soon');
    expect(clockState(due, 'IN_PROGRESS', new Date('2026-01-11T00:00:00Z'))).toBe('overdue');
    expect(clockState(due, 'COMPLETED', new Date('2026-01-11T00:00:00Z'))).toBe('closed');
  });
});

describe('field encryption helpers', () => {
  it('only text, emails and phones fields can be encrypted', () => {
    expect(isEncryptedField({ type: 'TEXT', settings: { encrypted: true } })).toBe(true);
    expect(isEncryptedField({ type: 'NUMBER', settings: { encrypted: true } })).toBe(false);
    expect(isEncryptedField({ type: 'TEXT', settings: {} })).toBe(false);
    expect(isCiphertext('kenc1.a.b.c')).toBe(true);
    expect(isCiphertext('hello')).toBe(false);
  });
  it('produces normalised blind-index terms', () => {
    expect(blindTerms('TEXT', '  Secret ')).toEqual(['Secret']);
    expect(blindTerms('EMAILS', { primaryEmail: ' A@X.com ', additionalEmails: ['B@x.com'] })).toEqual(['a@x.com', 'b@x.com']);
    const t = blindTerms('PHONES', { primaryPhoneNumber: '0803 123 4567', primaryPhoneCallingCode: '+234' });
    expect(t).toContain('8031234567');
    expect(t).toContain('2348031234567');
    expect(blindTerms('TEXT', null)).toEqual([]);
  });
});

describe('certificates', () => {
  const svc = new CertificateService({} as never, { ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') } as never);
  it('canonical JSON ignores key order', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(canonicalJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
  });
  it('verifies untampered bodies and rejects edits', async () => {
    const { createHash } = await import('node:crypto');
    const body = { kind: 'x', n: 3 };
    const hash = createHash('sha256').update(canonicalJson(body)).digest('hex');
    const sig = svc.sign(hash);
    expect(svc.verify(body, hash, sig)).toBe(true);
    expect(svc.verify({ ...body, n: 4 }, hash, sig)).toBe(false);
    expect(svc.verify(body, hash, svc.sign('other'))).toBe(false);
    expect(svc.verify(body, hash, 'zz')).toBe(false);
  });
});

describe('anonymise patch', () => {
  const f = (apiName: string, type: FieldMeta['type'], extra: Partial<FieldMeta> = {}): FieldMeta => ({
    id: apiName, universalId: apiName, apiName, label: apiName, description: null, icon: null, type, isSystem: false, isCustom: false, isNullable: true,
    isUnique: false, defaultValue: null, options: null, settings: {}, relation: null, isActive: true, position: 0, ...extra,
  });
  const obj = { fields: [f('name', 'FULL_NAME', { isNullable: false }), f('emails', 'EMAILS'), f('title', 'TEXT', { isNullable: false }), f('age', 'NUMBER'), f('id', 'UUID', { isSystem: true }), f('note', 'TEXT')] } as unknown as ObjectMeta;
  it('blanks personal-data fields with type-correct values', () => {
    expect(buildAnonymisePatch(obj)).toEqual({ name: { firstName: 'REDACTED', lastName: '' }, emails: null, title: 'REDACTED', note: null });
  });
  it('limits to named fields', () => {
    expect(buildAnonymisePatch(obj, ['emails'])).toEqual({ emails: null });
  });
});

describe('DPA and DPIA templates', () => {
  it('has versioned templates for NDPA, POPIA and Kenya DPA', () => {
    expect(DPA_TEMPLATES.map((t) => t.id).sort()).toEqual(['KENYA_DPA', 'NDPA', 'POPIA']);
    for (const t of DPA_TEMPLATES) expect(t.version).toMatch(/^\d{4}\.\d+$/);
  });
  it('renders parties and date', () => {
    const text = renderDpa(DPA_TEMPLATES[0]!, { controller: 'Acme Ltd', processor: 'Kasuwa', date: '2026-02-01' });
    expect(text).toContain('Acme Ltd');
    expect(text).toContain('Dated 2026-02-01');
    expect(text).not.toContain('{{');
  });
  it('scores DPIA risk from high-risk answers', () => {
    const t = DPIA_TEMPLATES.find((x) => x.id === 'MARKETING_PROFILING')!;
    const filled = Object.fromEntries(t.questions.map((q) => [q.id, 'No']));
    expect(dpiaRisk(t, filled)).toBe('LOW');
    expect(dpiaRisk(t, { ...filled, sensitive: 'Yes, health data' })).toBe('MEDIUM');
    expect(dpiaRisk(t, { ...filled, sensitive: 'yes', profiling: 'Yes' })).toBe('HIGH');
    expect(dpiaRisk(t, {})).toBe('MEDIUM');
  });
});
