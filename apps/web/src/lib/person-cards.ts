import { api } from './api';
import type { ListResponse, RecordRow } from './contracts';

export type PersonCard = { name: string | null; company: string | null };

const personName = (v: unknown): string | null => {
  if (v && typeof v === 'object') {
    const n = v as { firstName?: string; lastName?: string };
    return [n.firstName, n.lastName].filter(Boolean).join(' ') || null;
  }
  return typeof v === 'string' && v ? v : null;
};

/** Names (and company names) for a set of person ids, in two queries. People that no longer exist are simply missing from the map. */
export async function personCards(ids: string[], withCompany = false): Promise<Map<string, PersonCard>> {
  const out = new Map<string, PersonCard>();
  const unique = [...new Set(ids)].slice(0, 200);
  if (!unique.length) return out;
  const people = (await api.post<ListResponse<RecordRow>>('/records/person/query', { filter: { id: { in: unique } }, limit: unique.length })).data;
  const companyIds = withCompany ? [...new Set(people.map((p) => p.companyId).filter((x): x is string => typeof x === 'string'))] : [];
  const companies = new Map<string, string>();
  if (companyIds.length) {
    for (const c of (await api.post<ListResponse<RecordRow>>('/records/company/query', { filter: { id: { in: companyIds } }, limit: companyIds.length })).data) {
      if (typeof c.name === 'string') companies.set(c.id, c.name);
    }
  }
  for (const p of people) out.set(p.id, { name: personName(p.name), company: typeof p.companyId === 'string' ? (companies.get(p.companyId) ?? null) : null });
  return out;
}
