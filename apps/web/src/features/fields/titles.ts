'use client';

import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { objectMetaOptions } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { targetKey, type RefTarget } from './targets';

/** A reference resolved to something a human can read. */
export type Title = {
  id: string; label: string; icon?: string | null; missing?: boolean;
  /** The record has no label of its own yet (a draft invoice has no number); chips show a localised stand-in. */
  untitled?: { kind: 'draftInvoice' | 'untitled'; object: string };
};

type Waiter = { resolve: (t: Title) => void; reject: (e: unknown) => void };
type Batch = { waiters: Map<string, Waiter[]> };
const batches = new Map<string, Batch>();
const WINDOW_MS = 6;
const CHUNK = 100;

/**
 * DataLoader-style coalescing: every cell asking for a title in the same tick joins one request per target
 * (a page of 100 rows with 3 relation columns costs 3 requests, not 300). TanStack Query caches each answer.
 */
function load(key: string, id: string, run: (ids: string[]) => Promise<Map<string, Title>>): Promise<Title> {
  return new Promise<Title>((resolve, reject) => {
    let b = batches.get(key);
    if (!b) {
      const batch: Batch = { waiters: new Map() };
      b = batch;
      batches.set(key, batch);
      setTimeout(() => {
        batches.delete(key);
        void run([...batch.waiters.keys()]).then(
          (found) => {
            for (const [wid, ws] of batch.waiters) for (const w of ws) w.resolve(found.get(wid) ?? { id: wid, label: wid.slice(0, 8), missing: true });
          },
          (e) => { for (const ws of batch.waiters.values()) for (const w of ws) w.reject(e); },
        );
      }, WINDOW_MS);
    }
    const list = b.waiters.get(id) ?? [];
    list.push({ resolve, reject });
    b.waiters.set(id, list);
  });
}

type LabelMeta = { apiName?: string; labelSingular?: string; labelIdentifierField?: string | null } | null | undefined;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** A call is labelled by the party on the other end: who it was dialled to, or who it came from. */
function callLabel(rec: RecordRow | undefined): string {
  return rec?.direction === 'INBOUND' ? str(rec.fromNumber) || str(rec.toNumber) : str(rec?.toNumber) || str(rec?.fromNumber);
}

/** Label of a record from its object's label-identifier field, or null when it has none. */
export function labelOrNull(meta: LabelMeta, rec: RecordRow | undefined): string | null {
  if (meta?.apiName === 'call') {
    const c = callLabel(rec);
    if (c) return c;
  }
  const key = meta?.labelIdentifierField;
  const v = key ? rec?.[key] : undefined;
  if (v && typeof v === 'object') {
    const n = v as { firstName?: string; lastName?: string; name?: string };
    return [n.firstName, n.lastName].filter(Boolean).join(' ') || n.name || null;
  }
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' && v ? v : null;
}

/** Label of a record from its object's label-identifier field. */
export function labelOf(meta: LabelMeta, rec: RecordRow | undefined, fallback: string): string {
  return labelOrNull(meta, rec) ?? fallback;
}

async function fetchRecords(qc: QueryClient, object: string, ids: string[]): Promise<Map<string, Title>> {
  const meta = await qc.fetchQuery(objectMetaOptions(object));
  const out = new Map<string, Title>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const res = await api.post<ListResponse<RecordRow>>(`/records/${object}/query`, { filter: { id: { in: chunk } }, limit: CHUNK, withDeleted: true });
    for (const r of res.data) {
      const label = labelOrNull(meta, r);
      const untitled: Title['untitled'] = label ? undefined : { kind: object === 'invoice' && r.status === 'DRAFT' ? 'draftInvoice' : 'untitled', object: meta?.labelSingular ?? object };
      out.set(r.id, { id: r.id, label: label ?? r.id.slice(0, 8), icon: meta?.icon ?? null, ...(untitled ? { untitled } : {}) });
    }
  }
  return out;
}

async function fetchMembers(ids: string[]): Promise<Map<string, Title>> {
  const out = new Map<string, Title>();
  for (let i = 0; i < ids.length; i += 100) {
    const res = await api.get<ItemResponse<{ id: string; name: string; email: string }[]>>('/members/directory', { query: { ids: ids.slice(i, i + 100).join(',') } });
    for (const m of res.data) out.set(m.id, { id: m.id, label: m.name || m.email });
  }
  return out;
}

async function fetchProgrammes(qc: QueryClient, ids: string[]): Promise<Map<string, Title>> {
  const all = await qc.fetchQuery({
    queryKey: qk(getTenant(), 'programmes'),
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<ItemResponse<{ id: string; name: string }[]>>('/programmes')).data,
  });
  const out = new Map<string, Title>();
  for (const p of all) if (ids.includes(p.id)) out.set(p.id, { id: p.id, label: p.name });
  return out;
}

function resolveTitle(qc: QueryClient, target: RefTarget, id: string): Promise<Title> {
  const key = `${getTenant()}|${targetKey(target)}`;
  switch (target.kind) {
    case 'record': return load(key, id, (ids) => fetchRecords(qc, target.object, ids));
    case 'member': return load(key, id, fetchMembers);
    case 'programme': return load(key, id, (ids) => fetchProgrammes(qc, ids));
  }
}

export const titleKey = (target: RefTarget, id: string) => qk(getTenant(), 'titles', targetKey(target), id);

/** The title of one referenced record, member or programme. Batched and cached; `data` is undefined while loading. */
export function useTitle(target: RefTarget | null, id: unknown) {
  const qc = useQueryClient();
  const valid = typeof id === 'string' && id.length > 0 && !!target;
  return useQuery({
    queryKey: valid ? titleKey(target, id) : qk(getTenant(), 'titles', 'none'),
    enabled: valid,
    staleTime: 60_000,
    queryFn: () => resolveTitle(qc, target!, id as string),
  });
}

/** Titles for a list of ids (multi-reference fields); each id still joins the shared batch. */
export function useTitles(target: RefTarget | null, ids: string[]): Map<string, string> {
  const qc = useQueryClient();
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: target ? titleKey(target, id) : qk(getTenant(), 'titles', 'none', id),
      enabled: !!target,
      staleTime: 60_000,
      queryFn: () => resolveTitle(qc, target!, id),
    })),
  });
  const out = new Map<string, string>();
  results.forEach((r, i) => { if (r.data) out.set(ids[i]!, r.data.label); });
  return out;
}
