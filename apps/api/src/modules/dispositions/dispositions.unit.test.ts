import { describe, expect, it } from 'vitest';
import { missingRequired, nest, NodeInput } from './dispositions.service';

describe('nest', () => {
  const row = (id: string, parent: string | null, position: number, label = id) => ({
    id, tree_id: 't', parent_id: parent, code: id, label, position, wrapup_seconds: 0, required_fields: [], mapping: [], callback: false, external_code: null, category: null,
  });
  it('builds the tree ordered by position then label', () => {
    const t = nest([row('b', null, 1), row('a', null, 0), row('a2', 'a', 1), row('a1', 'a', 0)]);
    expect(t.map((n) => n.code)).toEqual(['a', 'b']);
    expect(t[0]!.children.map((n) => n.code)).toEqual(['a1', 'a2']);
  });
});

describe('missingRequired', () => {
  const existing = (t: string, f: string) => (t === 'person' && f === 'city' ? 'Lagos' : undefined);
  it('treats a value already on the record as satisfying the requirement', () => {
    expect(missingRequired(['person.city', 'opportunity.stage'], {}, existing, undefined)).toEqual(['opportunity.stage']);
  });
  it('accepts submitted values, rejects blanks, and handles notes', () => {
    expect(missingRequired(['opportunity.stage'], { 'opportunity.stage': 'WON' }, existing, undefined)).toEqual([]);
    expect(missingRequired(['opportunity.stage'], { 'opportunity.stage': '  ' }, existing, undefined)).toEqual(['opportunity.stage']);
    expect(missingRequired(['notes'], {}, existing, undefined)).toEqual(['notes']);
    expect(missingRequired(['notes'], {}, existing, 'called back')).toEqual([]);
  });
});

describe('NodeInput', () => {
  it('validates required-field keys and mapping targets', () => {
    expect(NodeInput.safeParse({ code: 'SALE', label: 'Sale', requiredFields: ['notes', 'opportunity.stage'] }).success).toBe(true);
    expect(NodeInput.safeParse({ code: 'SALE', label: 'Sale', requiredFields: ['bogus.stage'] }).success).toBe(false);
    expect(NodeInput.safeParse({ code: 'SALE', label: 'Sale', mapping: [{ target: 'call', field: 'x', value: 1 }] }).success).toBe(false);
    expect(NodeInput.safeParse({ code: 'bad code!', label: 'Sale' }).success).toBe(false);
  });
});
