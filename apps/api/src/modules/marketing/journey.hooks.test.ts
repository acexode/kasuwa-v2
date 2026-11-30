import { describe, expect, it } from 'vitest';
import { blockedJourneyFields } from './journey.hooks';

describe('blockedJourneyFields', () => {
  const live = { status: 'active', name: 'Welcome', definition: { start: 's1' }, entry: { kind: 'manual' } };

  it('blocks changes to versioned fields of a live or paused journey', () => {
    expect(blockedJourneyFields(live, { definition: { start: 's2' } })).toEqual(['definition']);
    expect(blockedJourneyFields({ ...live, status: 'paused' }, { name: 'Renamed' })).toEqual(['name']);
  });

  it('allows status, description and unchanged values', () => {
    expect(blockedJourneyFields(live, { status: 'paused', description: 'x' })).toEqual([]);
    expect(blockedJourneyFields(live, { definition: { start: 's1' } })).toEqual([]);
  });

  it('allows anything on draft and archived journeys', () => {
    expect(blockedJourneyFields({ ...live, status: 'draft' }, { definition: { start: 's2' } })).toEqual([]);
    expect(blockedJourneyFields(null, { definition: {} })).toEqual([]);
  });
});
