import { RAIL_LIMIT, RAIL_PRESETS } from '@kasuwa/shared';
import { describe, expect, it } from 'vitest';
import type { ApiNavNode } from '@/features/navigation/nav-model';
import { railFromTree } from './labelled-rail';

let n = 0;
const node = (over: Partial<ApiNavNode>): ApiNavNode => ({ id: `n${++n}`, memberId: null, parentId: null, type: 'LINK', label: 'X', icon: null, target: {}, position: n, children: [], ...over });
const seeded = (key: string, label: string, target: Record<string, string>, type: ApiNavNode['type'] = 'LINK') => node({ type, label, target: { rail: key, ...target } });

describe('the rail follows the workspace menu', () => {
  it('has no opinion when the workspace has no menu yet', () => {
    expect(railFromTree(undefined, 'acme')).toBeNull();
    expect(railFromTree([], 'acme')).toBeNull();
  });

  it('keeps the menu order, with the drawn icon and href of a seeded destination', () => {
    const rail = railFromTree([
      seeded('calls', 'Calls', { url: '/calls' }),
      seeded('home', 'Home', { url: '/' }),
      seeded('deals', 'Deals', { objectApiName: 'opportunity' }, 'OBJECT'),
    ], 'acme')!;
    expect(rail.map((d) => d.id)).toEqual(['calls', 'home', 'deals']);
    expect(rail[1]!.href('acme')).toBe('/acme');
    expect(rail[2]!.href('acme')).toBe('/acme/objects/opportunity');
    // Untouched labels stay translatable through the existing key; a rename wins.
    expect(rail[0]!.label).toBeUndefined();
    expect(rail[0]!.labelKey).toBe('shell.rail.calls');
  });

  it('uses the admin\'s own label once a seeded item is renamed', () => {
    const rail = railFromTree([seeded('inbox', 'Customer messages', { url: '/inbox' })], 'acme')!;
    expect(rail[0]).toMatchObject({ id: 'inbox', label: 'Customer messages' });
  });

  it('shows items the admin added, and skips folders, sections and items with nowhere to go', () => {
    const rail = railFromTree([
      node({ type: 'SECTION', label: 'Group' }),
      node({ type: 'FOLDER', label: 'Folder' }),
      node({ type: 'LINK', label: 'Broken', target: {} }),
      node({ type: 'OBJECT', label: 'Leads', icon: 'user-plus', target: { objectApiName: 'lead' } }),
      node({ type: 'LINK', label: 'Status page', target: { url: 'https://status.example.com' } }),
    ], 'acme')!;
    expect(rail.map((d) => d.label)).toEqual(['Leads', 'Status page']);
    expect(rail[0]!.href('acme')).toBe('/acme/objects/lead');
    expect(rail[1]!.href('acme')).toBe('https://status.example.com');
  });

  it('shows at most RAIL_LIMIT items; the rest stay in the menu', () => {
    const many = RAIL_PRESETS.b2b.map((k) => seeded(k, k, { url: `/${k}` }));
    expect(many.length).toBeGreaterThan(RAIL_LIMIT);
    expect(railFromTree(many, 'acme')).toHaveLength(RAIL_LIMIT);
  });
});
