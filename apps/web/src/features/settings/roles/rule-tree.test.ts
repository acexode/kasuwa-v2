import { describe, expect, it } from 'vitest';
import { fromPredicate, mapItem, newGroup, newLeaf, predicateDepth, toPredicate, type Predicate } from './rule-tree';
import { setFieldPerm } from './field-permissions';

describe('rule tree <-> predicate', () => {
  it('builds nested and/or/not and drops incomplete rows', () => {
    const tree = newGroup([
      newLeaf({ field: 'ownerId', op: 'eq', source: 'ref', value: 'currentMember.id' }),
      newGroup([newLeaf({ field: 'stage', op: 'in', value: 'won, lost' }), newLeaf({ field: 'amount', op: 'gt', value: '100' })], { join: 'or', negate: true }),
      newLeaf({ field: '' }),
    ]);
    expect(toPredicate(tree)).toEqual({
      and: [
        { field: 'ownerId', op: 'eq', ref: 'currentMember.id' },
        { not: { or: [{ field: 'stage', op: 'in', value: ['won', 'lost'] }, { field: 'amount', op: 'gt', value: 100 }] } },
      ],
    });
  });

  it('collapses a single child and returns null for an empty tree', () => {
    expect(toPredicate(newGroup([newLeaf({ field: 'a', op: 'isNull' })]))).toEqual({ field: 'a', op: 'isNull' });
    expect(toPredicate(newGroup([newLeaf()]))).toBeNull();
  });

  it('round-trips a predicate with more than one level of nesting', () => {
    const p: Predicate = {
      or: [
        { and: [{ field: 'a', op: 'eq', value: 'x' }, { not: { field: 'b', op: 'isNull' } }] },
        { and: [{ field: 'c', op: 'in', value: [1, 2] }, { or: [{ field: 'd', op: 'neq', ref: 'currentMember.userId' }, { field: 'e', op: 'contains', value: 'z' }] }] },
      ],
    };
    expect(toPredicate(fromPredicate(p))).toEqual(p);
    expect(predicateDepth(p)).toBe(3);
  });

  it('edits and removes items by id', () => {
    const leaf = newLeaf({ field: 'a' });
    const inner = newGroup([leaf]);
    const root = newGroup([inner]);
    const renamed = mapItem(root, leaf.id, (l) => ({ ...(l as typeof leaf), field: 'b' }));
    expect(toPredicate(renamed)).toEqual({ field: 'b', op: 'eq', value: '' });
    expect(toPredicate(mapItem(root, inner.id, () => null))).toBeNull();
  });
});

describe('field permission updates', () => {
  it('sets, merges and clears entries', () => {
    let list = setFieldPerm([], 'f1', 'canRead', false);
    list = setFieldPerm(list, 'f1', 'canUpdate', true);
    expect(list).toEqual([{ fieldId: 'f1', canRead: false, canUpdate: true }]);
    list = setFieldPerm(list, 'f1', 'canRead', null);
    list = setFieldPerm(list, 'f1', 'canUpdate', null);
    expect(list).toEqual([]);
  });
});
