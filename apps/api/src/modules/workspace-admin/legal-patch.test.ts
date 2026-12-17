import { describe, expect, it } from 'vitest';
import { LegalPatch } from './workspace-admin.service';

describe('LegalPatch', () => {
  it('accepts http and https policy links and null to clear one', () => {
    expect(LegalPatch.safeParse({ privacyPolicyUrl: 'https://example.com/privacy', termsUrl: null }).success).toBe(true);
    expect(LegalPatch.safeParse({ termsUrl: 'http://example.com/terms' }).success).toBe(true);
  });

  it('refuses links that are not web addresses', () => {
    expect(LegalPatch.safeParse({ privacyPolicyUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(LegalPatch.safeParse({ termsUrl: 'data:text/html;base64,AAAA' }).success).toBe(false);
    expect(LegalPatch.safeParse({ termsUrl: 'not a url' }).success).toBe(false);
  });
});
