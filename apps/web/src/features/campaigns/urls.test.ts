import { describe, expect, it } from 'vitest';
import { emailCampaignUrl } from './urls';

describe('emailCampaignUrl', () => {
  it('carries the audience of an old email broadcast link into the campaign flow', () => {
    expect(emailCampaignUrl('acme', {})).toBe('/acme/campaigns/new');
    expect(emailCampaignUrl('acme', { segment: 's1' })).toBe('/acme/campaigns/new?segment=s1');
    expect(emailCampaignUrl('acme', { event: 'e1', status: 'confirmed' })).toBe('/acme/campaigns/new?event=e1&status=confirmed');
    expect(emailCampaignUrl('acme', { status: 'confirmed' })).toBe('/acme/campaigns/new');
  });
});
