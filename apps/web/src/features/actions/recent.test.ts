import { describe, expect, it } from 'vitest';
import { setTenant } from '@/lib/api';
import { addRecent, recentKey } from './recent';

const saved = (tenant: string) => JSON.parse(localStorage.getItem(recentKey(tenant)) ?? '[]') as { id: string }[];

describe('recently viewed records', () => {
  it('are kept per workspace, so one workspace never shows another\'s records', () => {
    setTenant('alpha');
    addRecent({ object: 'company', id: 'a1', label: 'Alpha Ltd' });
    setTenant('beta');
    addRecent({ object: 'person', id: 'b1', label: 'Bea' });
    expect(saved('alpha').map((r) => r.id)).toEqual(['a1']);
    expect(saved('beta').map((r) => r.id)).toEqual(['b1']);
    // Back in the first workspace the list is its own again.
    setTenant('alpha');
    addRecent({ object: 'company', id: 'a2', label: 'Alpha Two' });
    expect(saved('alpha').map((r) => r.id)).toEqual(['a2', 'a1']);
    expect(saved('beta').map((r) => r.id)).toEqual(['b1']);
  });

  it('drops the old shared list on first use', () => {
    localStorage.setItem('kasuwa.recent-records', JSON.stringify([{ object: 'company', id: 'old', label: 'Old' }]));
    setTenant('gamma');
    addRecent({ object: 'company', id: 'g1', label: 'Gamma' });
    expect(localStorage.getItem('kasuwa.recent-records')).toBeNull();
    expect(saved('gamma').map((r) => r.id)).toEqual(['g1']);
  });
});
