import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /documents/library/folders -> { data: LibraryFolder[] } (apps/api documents/library.service.ts). */
export type LibraryFolder = { id: string; parentId: string | null; name: string; createdAt: string };
/** GET /documents/library/items?folderId=&search= -> { data: LibraryItem[] }; `links` are the records an item is linked to. */
export type LibraryItem = {
  id: string; folderId: string | null; fileId: string; name: string; kind: 'UPLOAD' | 'GENERATED' | 'SIGNED'; mimeType: string; size: number;
  templateId: string | null; sha256: string | null; createdAt: string; links?: { object: string; id: string }[];
};

const foldersKey = () => qk(getTenant(), 'documents', 'library-folders');
const itemsKey = () => qk(getTenant(), 'documents', 'library-items');

export const useLibraryFolders = () => useQuery({ queryKey: foldersKey(), queryFn: async () => (await api.get<{ data: LibraryFolder[] }>('/documents/library/folders')).data });

/** The list route leaves the links out, so the items linked to the target are asked for separately (?object=&id=) and marked. */
export const useLibraryItems = (target?: { object: string; id: string }) =>
  useQuery({
    queryKey: [...itemsKey(), target?.object ?? '', target?.id ?? ''],
    queryFn: async (): Promise<LibraryItem[]> => {
      const all = (await api.get<{ data: LibraryItem[] }>('/documents/library/items')).data;
      if (!target) return all;
      const mine = new Set((await api.get<{ data: LibraryItem[] }>('/documents/library/items', { query: target })).data.map((i) => i.id));
      return all.map((i) => (mine.has(i.id) ? { ...i, links: [target] } : i));
    },
  });

/** POST /documents/library/folders { name, parentId } -> { data: LibraryFolder } */
export function useCreateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; parentId: string | null }) => (await api.post<{ data: LibraryFolder }>('/documents/library/folders', input)).data,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: foldersKey() }); },
  });
}

/** POST /documents/library/items/:id/links { object, id } -> 204; DELETE .../links?object=&id= unlinks. */
export function useLinkItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, target, unlink }: { itemId: string; target: { object: string; id: string }; unlink?: boolean }) => {
      if (unlink) await api.delete(`/documents/library/items/${itemId}/links`, { query: target });
      else await api.post(`/documents/library/items/${itemId}/links`, target);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: itemsKey() });
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'doc-items') });
    },
  });
}
