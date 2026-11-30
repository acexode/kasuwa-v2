import { describe, expect, it } from 'vitest';
import { isSafeUrl, isVisible, mergeUrl, validateExpression } from './logic';

const user = { id: 'u1', memberId: 'm1', name: 'Ada' };

describe('button visibility', () => {
  it('is visible without an expression', () => {
    expect(isVisible(undefined, null, user)).toBe(true);
    expect(isVisible('  ', {}, user)).toBe(true);
  });
  it('evaluates against the record and the user', () => {
    expect(isVisible('stage = "WON"', { stage: 'WON' }, user)).toBe(true);
    expect(isVisible('stage = "WON"', { stage: 'LOST' }, user)).toBe(false);
    expect(isVisible('ownerId = user.memberId', { ownerId: 'm1' }, user)).toBe(true);
    expect(isVisible('ownerId = user.memberId', { ownerId: 'm2' }, user)).toBe(false);
    expect(isVisible('amount.amountMinor > 100', { amount: { amountMinor: 500 } }, user)).toBe(true);
  });
  it('fails closed on broken expressions and non-boolean results', () => {
    expect(isVisible('stage = = ', { stage: 'WON' }, user)).toBe(false);
    expect(isVisible('1 + 1', {}, user)).toBe(false);
    expect(isVisible('missing = "x"', {}, user)).toBe(false);
    expect(validateExpression('stage = "WON"')).toBeNull();
    expect(validateExpression('stage = =')).toBeTruthy();
    expect(validateExpression('')).toBeNull();
  });
});

describe('url merge', () => {
  it('url-encodes merged values and flattens composites', () => {
    const scope = { name: 'A&B Co', website: { primaryLinkUrl: 'https://a.test/x y' }, name2: { firstName: 'Ada', lastName: 'L' }, loc: { lat: 6.5, lng: 3.3 }, n: 0 };
    expect(mergeUrl('https://x.test/?q={{name}}&w={{website}}&p={{name2}}&l={{loc}}&n={{n}}&z={{nope}}', scope))
      .toBe('https://x.test/?q=A%26B%20Co&w=https%3A%2F%2Fa.test%2Fx%20y&p=Ada%20L&l=6.5%2C3.3&n=0&z=');
    expect(mergeUrl('/a/{{ record.id }}', { record: { id: 'r1' } })).toBe('/a/r1');
  });
  it('allows only safe schemes, checked after merging', () => {
    for (const ok of ['https://a.test', 'http://a.test', 'mailto:a@b.test', 'tel:+234800', '/records/company/1']) expect(isSafeUrl(ok), ok).toBe(true);
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '//evil.test', 'ftp://x', '', 'vbscript:x']) expect(isSafeUrl(bad), bad).toBe(false);
    // a template that is entirely a merge field cannot smuggle a scheme: the value is encoded
    expect(isSafeUrl(mergeUrl('{{u}}', { u: 'javascript:alert(1)' }))).toBe(false);
  });
});
