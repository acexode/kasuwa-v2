import { API_BASE, ApiError, getAccessToken, getTenant, refreshAccessToken } from '@/lib/api';

export type ColumnMapping = { column: number; target: string | null };
export type ImportJob = {
  id: string; objectId: string; fileName: string; sheet: string | null; headerRow: number; mapping: ColumnMapping[];
  options: { dedup: 'create' | 'skip' | 'update'; matchOn?: string[]; dateFormat?: 'DMY' | 'MDY' };
  status: 'UPLOADED' | 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED'; totalRows: number | null; processedRows: number; createdRows: number;
  updatedRows: number; skippedRows: number; errorRows: number; rejectedPath: string | null; error: string | null;
};
export type ImportPreview = {
  sheets: string[]; sheet: string | null; headerRow: number; header: string[]; totalRows?: number;
  rows: { rowNumber: number; cells: unknown[] }[];
  suggestedMapping: ColumnMapping[];
  fields: { apiName: string; label: string; type: string; isNullable: boolean }[];
  duplicateCriteria: string[][];
};
export type Validation = { checked: number; valid: number; invalid: number; errors: { rowNumber: number; errors: string[] }[] };

/** Multipart upload: the shared api client only speaks JSON, so this attaches the same auth and tenant headers itself. */
export async function uploadImportFile(object: string, file: File): Promise<ImportJob & { sheets: string[] }> {
  const send = () => {
    const body = new FormData();
    body.set('object', object);
    body.set('file', file);
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const tenant = getTenant();
    if (tenant) headers['X-Kasuwa-Tenant'] = tenant;
    return fetch(`${API_BASE}/imports`, { method: 'POST', headers, body, credentials: 'same-origin' });
  };
  let res = await send();
  if (res.status === 401 && (await refreshAccessToken())) res = await send();
  if (!res.ok) {
    const p = (await res.json().catch(() => ({}))) as { title?: string; detail?: string };
    throw new ApiError({ title: p.title ?? 'Upload failed', status: res.status, detail: p.detail });
  }
  return ((await res.json()) as { data: ImportJob & { sheets: string[] } }).data;
}

/** Template mappings are keyed by header text so they survive column reordering. */
export const toTemplate = (header: string[], mapping: ColumnMapping[]) => mapping.filter((m) => m.target).map((m) => ({ header: header[m.column] ?? '', target: m.target }));
export function applyTemplate(header: string[], tpl: { header: string; target: string | null }[]): ColumnMapping[] {
  const norm = (s: string) => s.toLowerCase().replace(/[_\-\s]+/g, ' ').trim();
  const by = new Map(tpl.map((t) => [norm(t.header), t.target]));
  return header.map((h, column) => ({ column, target: by.get(norm(h)) ?? null }));
}
