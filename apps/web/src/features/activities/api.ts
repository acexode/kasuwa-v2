import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

export type Target = { object: string; id: string };
export type RichNode = {
  type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: RichNode[];
};
export type RichDoc = { type: 'doc'; content?: RichNode[] };

export type Note = { id: string; title: string; body: RichDoc | null; bodyText: string; targets: Target[]; createdAt: string; updatedAt: string; createdBy: { name?: string } | null };
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type Task = {
  id: string; title: string; body: RichDoc | null; dueAt: string | null; status: TaskStatus; assigneeId: string | null;
  targets: Target[]; reminders: { id: string; remindAt: string; firedAt: string | null }[]; createdAt: string;
};
export type Comment = { id: string; parentId: string | null; authorMemberId: string | null; body: RichDoc; bodyText: string; createdAt: string; updatedAt: string; replies: Comment[] };
export type Member = { id: string; name: string; email: string; jobTitle?: string | null; pronunciation?: string | null };
export type StoredFile = { id: string; name: string; mimeType: string; size: number; createdAt: string; attachmentId: string | null };
export type TimelineEntry = {
  id: string; name: string; happenedAt: string; properties: { diff?: Record<string, { before: unknown; after: unknown }>; label?: string | null; title?: string | null; callId?: string; direction?: string; durationSeconds?: number | null } | null;
  linkedObject: string | null; linkedId: string | null; linkedName: string | null; actor: { name?: string; id?: string } | null;
};

const k = (...p: unknown[]) => qk(getTenant(), 'activities', ...p);
const list = <T,>(path: string, query: Record<string, string | number | boolean | undefined>) => api.get<ItemResponse<T[]>>(path, { query }).then((r) => r.data);

// ---- members ----
export const useMembers = () => useQuery({ queryKey: k('members'), staleTime: 5 * 60_000, queryFn: () => list<Member>('/members/directory', { limit: 100 }) });
export const searchMembers = (q: string) => list<Member>('/members/directory', { q, limit: 8 });

// ---- notes ----
export const useNotes = (t: Target) => useQuery({ queryKey: k('notes', t.object, t.id), queryFn: () => list<Note>('/notes', { object: t.object, id: t.id }) });

function useInvalidate(...keys: (readonly unknown[])[]) {
  const qc = useQueryClient();
  return () => Promise.all(keys.map((key) => qc.invalidateQueries({ queryKey: key })));
}

export function useSaveNote(t: Target) {
  const inv = useInvalidate(k('notes', t.object, t.id), qk(getTenant(), 'timeline', t.object, t.id));
  return useMutation({
    mutationFn: (v: { id?: string; title: string; body: RichDoc; targets?: Target[] }) =>
      v.id
        ? api.patch<ItemResponse<Note>>(`/notes/${v.id}`, { title: v.title, body: v.body })
        : api.post<ItemResponse<Note>>('/notes', { title: v.title, body: v.body, targets: v.targets?.length ? v.targets : [t] }),
    onSuccess: inv,
  });
}
export function useDeleteNote(t: Target) {
  const inv = useInvalidate(k('notes', t.object, t.id));
  return useMutation({ mutationFn: (id: string) => api.delete(`/notes/${id}`), onSuccess: inv });
}

// ---- tasks ----
export const useTasks = (t: Target) => useQuery({ queryKey: k('tasks', t.object, t.id), queryFn: () => list<Task>('/tasks', { object: t.object, id: t.id }) });
export const useMyTasks = (includeDone: boolean) => useQuery({ queryKey: k('tasks', 'mine', includeDone), queryFn: () => list<Task>('/tasks/mine', { includeDone }) });

export type NewTask = { title: string; dueAt?: string | null; assigneeId?: string | null; reminderOffsetsMinutes?: number[]; targets?: Target[] };
export function useCreateTask(t?: Target) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: NewTask) => api.post<ItemResponse<Task>>('/tasks', { ...v, targets: v.targets ?? (t ? [t] : []) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k('tasks') }),
  });
}
export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; patch: Partial<Pick<Task, 'title' | 'status' | 'dueAt' | 'assigneeId'>> }) => api.patch<ItemResponse<Task>>(`/tasks/${v.id}`, v.patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: k('tasks') }),
  });
}
export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.delete(`/tasks/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: k('tasks') }) });
}

// ---- comments ----
export const useComments = (t: Target) => useQuery({ queryKey: k('comments', t.object, t.id), queryFn: () => list<Comment>('/comments', { object: t.object, id: t.id }) });
export function useCreateComment(t: Target) {
  const inv = useInvalidate(k('comments', t.object, t.id), qk(getTenant(), 'timeline', t.object, t.id));
  return useMutation({
    mutationFn: (v: { body: RichDoc; parentId?: string | null }) => api.post<ItemResponse<Comment>>('/comments', { target: t, body: v.body, parentId: v.parentId ?? null }),
    onSuccess: inv,
  });
}
export function useEditComment(t: Target) {
  const inv = useInvalidate(k('comments', t.object, t.id));
  return useMutation({ mutationFn: (v: { id: string; body: RichDoc }) => api.patch(`/comments/${v.id}`, { body: v.body }), onSuccess: inv });
}
export function useDeleteComment(t: Target) {
  const inv = useInvalidate(k('comments', t.object, t.id));
  return useMutation({ mutationFn: (id: string) => api.delete(`/comments/${id}`), onSuccess: inv });
}

// ---- files ----
export const useFiles = (t: Target) => useQuery({ queryKey: k('files', t.object, t.id), queryFn: () => list<StoredFile>('/files', { object: t.object, id: t.id }) });
export function useDeleteFile(t: Target) {
  const inv = useInvalidate(k('files', t.object, t.id));
  return useMutation({ mutationFn: (id: string) => api.delete(`/files/${id}`), onSuccess: inv });
}
export const fileDownloadUrl = async (id: string) => (await api.get<ItemResponse<{ url: string; expiresAt: string }>>(`/files/${id}/download-url`)).data.url;

// ---- timeline ----
export const useTimeline = (t: Target) => useQuery({ queryKey: qk(getTenant(), 'timeline', t.object, t.id), queryFn: () => list<TimelineEntry>('/timeline', { object: t.object, id: t.id, limit: 100 }) });
