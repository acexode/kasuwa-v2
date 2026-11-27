import { describe, expect, it } from 'vitest';
import { ancestorsOf, diffAssignments, matchTerritories, normaliseForRules, wouldCycle, type TerritoryNode } from './territory.logic';

const node = (id: string, name: string, parentId: string | null, criteria: TerritoryNode['criteria'], position = 0): TerritoryNode => ({ id, name, parentId, criteria, position });
const tree = [
  node('ng', 'Nigeria', null, { 'address.country': { eq: 'NG' } }),
  node('sw', 'South West', 'ng', { 'address.state': { in: ['Lagos', 'Ogun'] } }),
  node('lag', 'Lagos Enterprise', 'sw', { and: [{ 'address.state': { eq: 'Lagos' } }, { employees: { gte: 200 } }] }),
  node('abj', 'Abuja', 'ng', { 'address.state': { eq: 'FCT' } }),
  node('empty', 'Unruled', null, {}),
];

describe('territory matching', () => {
  it('assigns the most specific territory and drops ancestors that also match', () => {
    const hits = matchTerritories(tree, { address: { country: 'NG', state: 'Lagos' }, employees: 500 });
    expect(hits.map((h) => h.id)).toEqual(['lag']);
  });

  it('falls back to the broader territory when the narrow rule fails', () => {
    expect(matchTerritories(tree, { address: { country: 'NG', state: 'Lagos' }, employees: 10 }).map((h) => h.id)).toEqual(['sw']);
    expect(matchTerritories(tree, { address: { country: 'NG', state: 'Kano' } }).map((h) => h.id)).toEqual(['ng']);
  });

  it('never matches a territory with empty rules, and returns nothing when nothing matches', () => {
    expect(matchTerritories(tree, { address: { country: 'GH' } })).toEqual([]);
  });

  it('keeps sibling territories that both match', () => {
    const t = [node('a', 'A', null, { 'address.state': { eq: 'Lagos' } }, 1), node('b', 'B', null, { employees: { gte: 1 } }, 0)];
    expect(matchTerritories(t, { address: { state: 'Lagos' }, employees: 5 }).map((h) => h.id)).toEqual(['b', 'a']);
  });

  it('maps lead-shaped records (flat country/state) onto the account shape', () => {
    const n = normaliseForRules({ country: 'NG', state: 'FCT', companySize: 40 });
    expect(n.address).toMatchObject({ country: 'NG', state: 'FCT' });
    expect(n.employees).toBe(40);
    expect(matchTerritories(tree, { country: 'NG', state: 'FCT' }).map((h) => h.id)).toEqual(['abj']);
  });
});

describe('hierarchy helpers', () => {
  it('lists ancestors nearest first', () => {
    expect(ancestorsOf(new Map(tree.map((n) => [n.id, n])), 'lag')).toEqual(['lag', 'sw', 'ng']);
  });

  it('detects parent cycles', () => {
    const m = new Map(tree.map((n) => [n.id, n]));
    expect(wouldCycle(m, 'ng', 'lag')).toBe(true);
    expect(wouldCycle(m, 'lag', 'ng')).toBe(false);
    expect(wouldCycle(m, 'ng', 'ng')).toBe(true);
    expect(wouldCycle(m, 'ng', null)).toBe(false);
  });

  it('diffs stored and desired assignments', () => {
    const a = (r: string, t: string) => ({ object: 'company', recordId: r, territoryId: t });
    const d = diffAssignments([a('1', 'x'), a('2', 'x')], [a('2', 'x'), a('3', 'y')]);
    expect(d.add).toEqual([a('3', 'y')]);
    expect(d.remove).toEqual([a('1', 'x')]);
  });
});
