import { describe, expect, it } from 'vitest';
import { parseDrafts } from './translation-draft.service';

describe('parseDrafts', () => {
  const items = [{ id: 'a', text: 'Name' }, { id: 'b', text: 'Stage' }, { id: 'c', text: 'Owner' }];
  it('keeps only asked-for, non-empty string replies', () => {
    const r = parseDrafts('Sure! {"a":" Nom ","b":"","c":5,"zzz":"x"}', items);
    expect(r).toEqual({ a: 'Nom' });
  });
  it('returns nothing for text that is not JSON', () => {
    expect(parseDrafts('no json here', items)).toEqual({});
    expect(parseDrafts('{broken', items)).toEqual({});
  });
});
