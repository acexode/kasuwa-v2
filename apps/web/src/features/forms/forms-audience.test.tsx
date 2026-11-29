import { describe, expect, it } from 'vitest';
import { audienceOf } from './forms-page';

describe('form audience setting', () => {
  it('keeps what a form without an audience always did', () => {
    expect(audienceOf({ target: 'contact', settings: {} })).toBe('contact');
    expect(audienceOf({ target: 'lead', settings: {} })).toBe('lead');
    expect(audienceOf({ target: 'lead', settings: { audience: 'lead_and_contact' } })).toBe('lead_and_contact');
  });
});
