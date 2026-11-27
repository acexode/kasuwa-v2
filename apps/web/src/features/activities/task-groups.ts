import type { Task } from './api';

/** Pure: groups tasks into overdue / today / upcoming / no date / done for the "my tasks" page. */
export function groupTasks(tasks: Task[], now = new Date()): { key: 'overdue' | 'today' | 'upcoming' | 'noDate' | 'done'; tasks: Task[] }[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const endOfToday = startOfToday + 86_400_000;
  const g = { overdue: [] as Task[], today: [] as Task[], upcoming: [] as Task[], noDate: [] as Task[], done: [] as Task[] };
  for (const t of tasks) {
    if (t.status === 'DONE') g.done.push(t);
    else if (!t.dueAt) g.noDate.push(t);
    else {
      const due = new Date(t.dueAt).getTime();
      (due < startOfToday ? g.overdue : due < endOfToday ? g.today : g.upcoming).push(t);
    }
  }
  return (['overdue', 'today', 'upcoming', 'noDate', 'done'] as const).map((key) => ({ key, tasks: g[key] })).filter((x) => x.tasks.length);
}
