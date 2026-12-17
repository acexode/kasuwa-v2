import { describe, expect, it } from 'vitest';
import { mergeMessages } from './merge-messages';

describe('mergeMessages', () => {
  it('merges nested namespaces without mutating inputs', () => {
    const a = { common: { save: 'Save' }, shell: { nav: { home: 'Home' } } };
    const b = { shell: { nav: { deals: 'Deals' }, title: 'App' }, crm: { x: 'X' } };
    const out = mergeMessages(a, b);
    expect(out).toEqual({ common: { save: 'Save' }, shell: { nav: { home: 'Home', deals: 'Deals' }, title: 'App' }, crm: { x: 'X' } });
    expect(a).toEqual({ common: { save: 'Save' }, shell: { nav: { home: 'Home' } } });
  });
});
