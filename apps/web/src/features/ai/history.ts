import type { Thread } from './api';

export type ThreadGroup = { key: 'today' | 'yesterday' | 'earlier'; threads: Thread[] };

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Groups conversations by when they were last active and filters them by title. Empty groups are dropped. */
export function groupThreads(threads: Thread[], query: string, now = new Date()): ThreadGroup[] {
  const q = query.trim().toLowerCase();
  const today = dayStart(now);
  const yesterday = today - 86_400_000;
  const groups: ThreadGroup[] = [
    { key: 'today', threads: [] },
    { key: 'yesterday', threads: [] },
    { key: 'earlier', threads: [] },
  ];
  for (const th of [...threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    if (q && !(th.title ?? '').toLowerCase().includes(q)) continue;
    const t = new Date(th.updatedAt).getTime();
    groups[t >= today ? 0 : t >= yesterday ? 1 : 2]!.threads.push(th);
  }
  return groups.filter((g) => g.threads.length);
}
