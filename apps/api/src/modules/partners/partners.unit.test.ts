import { describe, expect, it } from 'vitest';
import { domainOf, normaliseCompanyName, sameCustomer, searchToken } from './conflicts';
import { pickPartner } from './lead-distribution.service';
import { tierRank } from './standard-objects';

describe('customer matching', () => {
  it('normalises legal suffixes, punctuation, case and accents', () => {
    expect(normaliseCompanyName('Dangote Industries Ltd.')).toBe('dangote industries');
    expect(normaliseCompanyName('  DANGOTE   industries LIMITED ')).toBe('dangote industries');
    expect(normaliseCompanyName('Café & Co Nigeria Plc')).toBe('cafe and');
    expect(normaliseCompanyName('Ltd')).toBe('ltd');
  });
  it('extracts business domains and ignores personal mail', () => {
    expect(domainOf('https://www.Acme.com/about')).toBe('acme.com');
    expect(domainOf('jane@acme.com')).toBe('acme.com');
    expect(domainOf('jane@gmail.com')).toBeNull();
    expect(domainOf('not a domain')).toBeNull();
    expect(domainOf(null)).toBeNull();
  });
  it('matches on domain or normalised name, never on a mere shared word', () => {
    expect(sameCustomer({ name: 'Acme Ltd', domain: null }, { name: 'ACME Limited', domain: null })).toBe(true);
    expect(sameCustomer({ name: 'Foo', domain: 'acme.com' }, { name: 'Bar', domain: 'acme.com' })).toBe(true);
    expect(sameCustomer({ name: 'Acme Foods', domain: null }, { name: 'Acme Motors', domain: null })).toBe(false);
    expect(searchToken('The Acme Group Ltd')).toBe('acme');
  });
});

describe('partner lead rotation', () => {
  const ps = [{ id: 'a', tier: 'GOLD', openCount: 3 }, { id: 'b', tier: 'REGISTERED', openCount: 0 }, { id: 'c', tier: 'REGISTERED', openCount: 1 }];
  it('round robin walks the sorted partners', () => {
    let cursor = 0;
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      const p = pickPartner(ps, 'round_robin', cursor)!;
      seen.push(p.id);
      cursor = p.nextCursor;
    }
    expect(seen).toEqual(['a', 'b', 'c', 'a', 'b', 'c']);
  });
  it('tier weighted gives higher tiers more turns', () => {
    let cursor = 0;
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 50; i++) {
      const p = pickPartner(ps, 'tier_weighted', cursor)!;
      counts[p.id]!++;
      cursor = p.nextCursor;
    }
    expect(counts.a).toBe(3 * counts.b!);
    expect(counts.b).toBe(counts.c);
  });
  it('first available picks the least loaded partner and an empty pool picks nobody', () => {
    expect(pickPartner(ps, 'first_available', 0)!.id).toBe('b');
    expect(pickPartner([], 'round_robin', 0)).toBeNull();
  });
  it('ranks tiers', () => {
    expect(tierRank('PLATINUM')).toBeGreaterThan(tierRank('GOLD'));
    expect(tierRank(undefined)).toBe(0);
  });
});
