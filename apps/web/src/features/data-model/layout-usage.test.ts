import { describe, expect, it } from 'vitest';
import type { Layout, LayoutWidget } from '@/features/layouts/types';
import { addFieldToLayouts, countLayoutsShowing, layoutShowsField } from './layout-usage';

const w = (type: LayoutWidget['type'], config: Record<string, unknown> = {}): LayoutWidget => ({ id: type + JSON.stringify(config), type, title: '', config, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 });
const layout = (id: string, widgets: LayoutWidget[]): Layout => ({ id, name: id, type: 'RECORD_PAGE', objectId: 'o', recordTypeId: null, roleIds: [], programmeIds: [], isDefault: false, tabs: [{ id: 't', title: 'T', icon: null, layoutMode: 'vertical', position: 0, widgets }] });

describe('layout usage of a field', () => {
  const all = layout('all', [w('FIELDS')]);
  const listed = layout('listed', [w('FIELDS', { fields: ['name'] })]);
  const single = layout('single', [w('FIELD', { fieldApiName: 'x' }), w('TIMELINE')]);
  it('counts layouts that show a field', () => {
    expect(layoutShowsField(all, 'x')).toBe(true);
    expect(layoutShowsField(listed, 'x')).toBe(false);
    expect(countLayoutsShowing([all, listed, single], 'x')).toBe(2);
    expect(countLayoutsShowing([all, listed, single], 'name')).toBe(2);
  });
  it('adds the field only to layouts with hand-picked cards', () => {
    const changed = addFieldToLayouts([all, listed, single], 'x');
    expect(changed.map((l) => l.id)).toEqual(['listed']);
    expect(changed[0]!.tabs[0]!.widgets[0]!.config.fields).toEqual(['name', 'x']);
  });
});
