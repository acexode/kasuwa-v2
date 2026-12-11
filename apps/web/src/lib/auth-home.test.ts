import { describe, expect, it } from 'vitest';
import { flattenMe, isLiveMembership, type ApiMeResponse, type MeResponse } from './contracts';
import { homeFor } from './auth';

const user = { id: 'u1', email: 'a@b.test', name: 'A' } as MeResponse['user'];
const member = (slug: string, tenantStatus?: string) => ({ tenantId: slug, memberId: `m-${slug}`, slug, name: slug, ...(tenantStatus ? { tenantStatus } : {}) });

describe('where a signed-in user lands', () => {
  it('skips deleted and suspended workspaces', () => {
    const me: MeResponse = { user, memberships: [member('gone', 'deleted'), member('paused', 'suspended'), member('live', 'active')] };
    expect(homeFor(me)).toBe('/live');
  });

  it('offers to create a workspace when none is left', () => {
    expect(homeFor({ user, memberships: [member('gone', 'deleted')] })).toBe('/create-workspace');
    expect(homeFor({ user, memberships: [] })).toBe('/create-workspace');
  });

  it('keeps working for responses that carry no workspace status', () => {
    expect(homeFor({ user, memberships: [member('old')] })).toBe('/old');
    expect(isLiveMembership(member('old'))).toBe(true);
  });

  it('still honours a safe ?next= path', () => {
    expect(homeFor({ user, memberships: [member('gone', 'deleted')] }, '/live/deals')).toBe('/live/deals');
    expect(homeFor({ user, memberships: [member('live', 'active')] }, '//evil.test')).toBe('/live');
  });

  it('carries the workspace status through from the API shape', () => {
    const api: ApiMeResponse = { user, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'gone', name: 'Gone', status: 'deleted' } }] };
    expect(flattenMe(api).memberships[0]).toMatchObject({ slug: 'gone', status: 'active', tenantStatus: 'deleted' });
  });
});
