import { describe, expect, it } from 'vitest';
import type { FieldMetadata } from '@/lib/contracts';
import {
  emailsToList, fromDraft, isFieldEditable, linksToList, listEntryError, listToEmails, listToLinks, listToPhones, nameToLabelValue, phonesToList, sameValue, toAddress, toDraft,
} from './codec';
import { createFields, detailFields, refTarget } from './targets';

const f = (apiName: string, type: FieldMetadata['type'], extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName, type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});

describe('multi-value composites', () => {
  it('keeps the primary first and preserves extra keys', () => {
    expect(emailsToList({ primaryEmail: 'a@x.co', additionalEmails: ['b@x.co'] })).toEqual(['a@x.co', 'b@x.co']);
    expect(listToEmails(['a@x.co', ' ', 'b@x.co'], { primaryEmail: 'old@x.co', additionalEmails: [], flag: 1 })).toEqual({ primaryEmail: 'a@x.co', additionalEmails: ['b@x.co'], flag: 1 });
    expect(listToEmails([' '], null)).toBeNull();
  });
  it('round-trips phones and links, keeping labels of surviving extras', () => {
    const phones = { primaryPhoneNumber: '0801', primaryPhoneCallingCode: '+234', additionalPhones: [{ number: '0802', callingCode: '+234' }] };
    expect(phonesToList(phones)).toEqual(['0801', '0802']);
    expect(listToPhones(['0801', '0802', '0803'], phones)).toMatchObject({ primaryPhoneCallingCode: '+234', additionalPhones: [{ number: '0802', callingCode: '+234' }, { number: '0803' }] });
    const links = { primaryLinkUrl: 'a.com', secondaryLinks: [{ url: 'b.com', label: 'Blog' }] };
    expect(linksToList(links)).toEqual(['a.com', 'b.com']);
    expect(listToLinks(['a.com', 'b.com'], links)).toMatchObject({ secondaryLinks: [{ url: 'b.com', label: 'Blog' }] });
  });
  it('validates entries', () => {
    expect(listEntryError('EMAILS', 'nope')).toBe('email');
    expect(listEntryError('EMAILS', 'a@b.co')).toBeNull();
    expect(listEntryError('PHONES', 'abc')).toBe('phone');
    expect(listEntryError('PHONES', '+234 801 234 5678')).toBeNull();
    expect(listEntryError('LINKS', 'anything')).toBeNull();
  });
});

describe('drafts', () => {
  it('parses numbers and flags junk', () => {
    expect(fromDraft(f('n', 'NUMBER'), '1,250.5', null)).toEqual({ ok: true, value: 1250.5 });
    expect(fromDraft(f('n', 'NUMBER'), 'abc', null)).toEqual({ ok: false, error: 'number' });
    expect(fromDraft(f('n', 'NUMBER', { settings: { kind: 'int' } }), '1.5', null)).toEqual({ ok: false, error: 'integer' });
    expect(fromDraft(f('n', 'NUMBER'), '', 5)).toEqual({ ok: true, value: null });
    expect(fromDraft(f('d', 'DURATION'), '-3', null)).toEqual({ ok: false, error: 'number' });
  });
  it('handles json, arrays, coordinates and rich text', () => {
    expect(fromDraft(f('j', 'RAW_JSON'), '{"a":1}', null)).toEqual({ ok: true, value: { a: 1 } });
    expect(fromDraft(f('j', 'RAW_JSON'), '{oops', null)).toEqual({ ok: false, error: 'json' });
    expect(fromDraft(f('a', 'ARRAY'), 'x, y ,,z', null)).toEqual({ ok: true, value: ['x', 'y', 'z'] });
    expect(fromDraft(f('g', 'GEOLOCATION'), '6.45, 3.39', { accuracy: 4 })).toEqual({ ok: true, value: { accuracy: 4, lat: 6.45, lng: 3.39 } });
    expect(fromDraft(f('g', 'GEOLOCATION'), '91, 0', null)).toEqual({ ok: false, error: 'coordinates' });
    expect(fromDraft(f('r', 'RICH_TEXT'), '# Hi', { blocknote: 'x' })).toEqual({ ok: true, value: { blocknote: 'x', markdown: '# Hi' } });
    expect(toDraft(f('r', 'RICH_TEXT'), { markdown: 'hello' })).toBe('hello');
    expect(toDraft(f('g', 'GEOLOCATION'), { lat: 1, lng: 2 })).toBe('1, 2');
  });
  it('builds addresses, nulling empty ones', () => {
    expect(toAddress({ street1: ' 1 Marina ', city: 'Lagos' }, { lat: 6, country: 'x' })).toMatchObject({ street1: '1 Marina', city: 'Lagos', state: null, lat: 6 });
    expect(toAddress({ street1: ' ' }, null)).toBeNull();
  });
  it('splits typed names for FULL_NAME labels', () => {
    expect(nameToLabelValue('FULL_NAME', 'Ada Chi Obi')).toEqual({ firstName: 'Ada Chi', lastName: 'Obi' });
    expect(nameToLabelValue('FULL_NAME', 'Ada')).toEqual({ firstName: 'Ada', lastName: '' });
    expect(nameToLabelValue('TEXT', 'Acme')).toBe('Acme');
    expect(sameValue(undefined, null)).toBe(true);
  });
});

describe('editability and field selection', () => {
  it('only edits user-facing types', () => {
    expect(isFieldEditable(f('x', 'TEXT'))).toBe(true);
    expect(isFieldEditable(f('x', 'RELATION'))).toBe(true);
    expect(isFieldEditable(f('x', 'TEXT', { isSystem: true }))).toBe(false);
    for (const t of ['ACTOR', 'FORMULA', 'POSITION', 'UUID', 'FILES', 'MORPH_RELATION'] as const) expect(isFieldEditable(f('x', t))).toBe(false);
  });
  it('hides plumbing from the detail card', () => {
    const fields = [
      f('id', 'UUID', { isSystem: true }), f('programmeId', 'UUID', { isSystem: true }), f('position', 'POSITION', { isSystem: true }),
      f('createdBy', 'ACTOR', { isSystem: true }), f('updatedBy', 'ACTOR', { isSystem: true }), f('createdAt', 'DATE_TIME', { isSystem: true }),
      f('deletedAt', 'DATE_TIME', { isSystem: true }), f('name', 'TEXT'), f('city', 'TEXT'), f('old', 'TEXT', { isActive: false }),
    ];
    expect(detailFields(fields).map((x) => x.apiName)).toEqual(['name', 'city']);
    expect(detailFields(fields, { multiProgramme: true }).map((x) => x.apiName)).toEqual(['programmeId', 'name', 'city']);
    expect(detailFields(fields, { labelField: 'name' }).map((x) => x.apiName)).toEqual(['city']);
    expect(createFields(fields).map((x) => x.apiName)).toEqual(['name', 'city']);
  });
  it('resolves reference targets', () => {
    expect(refTarget(f('c', 'RELATION', { relation: { targetObject: 'company' } }))).toEqual({ kind: 'record', object: 'company' });
    expect(refTarget(f('o', 'RELATION', { relation: { targetObject: 'tenantMember' } }))).toEqual({ kind: 'member' });
    expect(refTarget(f('programmeId', 'UUID'))).toEqual({ kind: 'programme' });
    expect(refTarget(f('tags', 'ARRAY', { settings: { itemType: 'UUID', targetObject: 'tag' } }))).toEqual({ kind: 'record', object: 'tag' });
    expect(refTarget(f('t', 'TEXT'))).toBeNull();
  });
});
