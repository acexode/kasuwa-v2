import { describe, expect, it } from 'vitest';
import { frameAncestorsValue, frameKeyFor } from './frame-policy';

describe('frame policy', () => {
  it('finds the workspace or survey link behind a public page path', () => {
    expect(frameKeyFor('/book/acme/demo')).toEqual({ kind: 'tenant', key: 'acme' });
    expect(frameKeyFor('/portal/acme/help/tickets')).toEqual({ kind: 'tenant', key: 'acme' });
    expect(frameKeyFor('/survey/abc.def')).toEqual({ kind: 'survey', key: 'abc.def' });
    expect(frameKeyFor('/sign/abc')).toBeNull();
    expect(frameKeyFor('/book')).toBeNull();
  });

  it('allows this app plus plain allowlisted origins only', () => {
    expect(frameAncestorsValue([])).toBe("'self'");
    expect(frameAncestorsValue(['https://intranet.acme.test', 'https://x.test; script-src *', 'not a url'])).toBe("'self' https://intranet.acme.test");
  });
});
