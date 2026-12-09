import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_FOLDERS, SAMPLE_ITEMS } from './document-library.fixtures';

/** Mirrors GET /documents/library/folders -> { data: LibraryFolder[] } (apps/api documents/library.service.ts). */
export type LibraryFolder = { id: string; parentId: string | null; name: string; createdAt: string };
/** Mirrors GET /documents/library/items?folderId=&search= -> { data: LibraryItem[] }; `links` are the records an item is linked to. */
export type LibraryItem = {
  id: string; folderId: string | null; fileId: string; name: string; kind: 'UPLOAD' | 'GENERATED' | 'SIGNED'; mimeType: string; size: number;
  templateId: string | null; sha256: string | null; createdAt: string; links?: { object: string; id: string }[];
};

export const useLibraryFolders = () => useSampleQuery<LibraryFolder[]>(['library-folders'], () => ({ populated: SAMPLE_FOLDERS, empty: [] }));

export const useLibraryItems = () => useSampleQuery<LibraryItem[]>(['library-items'], () => ({ populated: SAMPLE_ITEMS, empty: [] }));

/** POST /documents/library/folders { name, parentId } -> { data: LibraryFolder } */
export function useCreateFolder() {
  return useSampleMutation<LibraryFolder[], { name: string; parentId: string | null }, LibraryFolder>(['library-folders'], (current, input) => {
    const folder = { id: `fo-${Date.now()}`, parentId: input.parentId, name: input.name, createdAt: new Date().toISOString() };
    return { next: [...(current ?? []), folder], result: folder };
  });
}

/** POST /documents/library/items/:id/links { object, id } -> 204; DELETE .../links?object=&id= unlinks. */
export function useLinkItem() {
  return useSampleMutation<LibraryItem[], { itemId: string; target: { object: string; id: string }; unlink?: boolean }>(['library-items'], (current, { itemId, target, unlink }) => ({
    next: (current ?? []).map((i) => (i.id !== itemId ? i : { ...i, links: unlink ? (i.links ?? []).filter((l) => l.id !== target.id) : [...(i.links ?? []), target] })),
    result: undefined,
  }));
}
