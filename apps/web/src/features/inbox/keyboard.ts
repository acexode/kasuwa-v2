/** Pure helpers for keyboard triage of the conversation list (j/k move, e done, s snooze, a assign to me). */

export function moveSelection(ids: string[], current: string | null, delta: 1 | -1): string | null {
  if (!ids.length) return null;
  const i = current ? ids.indexOf(current) : -1;
  if (i === -1) return ids[delta === 1 ? 0 : ids.length - 1] ?? null;
  return ids[Math.min(Math.max(i + delta, 0), ids.length - 1)] ?? null;
}

/** After closing or snoozing the current row, the next row (or the previous at the end) takes its place. */
export function selectionAfterRemoval(ids: string[], removed: string): string | null {
  const i = ids.indexOf(removed);
  if (i === -1) return ids[0] ?? null;
  return ids[i + 1] ?? ids[i - 1] ?? null;
}

/** Snooze presets as ISO timestamps from `now`: an hour, this evening (18:00, or tomorrow if past), tomorrow 09:00. */
export function snoozePresets(now: Date): { id: 'hour' | 'evening' | 'tomorrow'; at: string }[] {
  const evening = new Date(now);
  evening.setHours(18, 0, 0, 0);
  if (evening <= now) evening.setDate(evening.getDate() + 1);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return [
    { id: 'hour', at: new Date(now.getTime() + 3600_000).toISOString() },
    { id: 'evening', at: evening.toISOString() },
    { id: 'tomorrow', at: tomorrow.toISOString() },
  ];
}

/** Text typed after a leading slash looks up canned responses by shortcut or name. */
export function cannedQuery(draft: string): string | null {
  const m = /^\/(\S*)$/.exec(draft);
  return m ? m[1]!.toLowerCase() : null;
}

/** Minutes left (negative when overdue) until an SLA due time, for the countdown chip. */
export function minutesUntil(iso: string | null, now: Date): number | null {
  return iso ? Math.round((new Date(iso).getTime() - now.getTime()) / 60_000) : null;
}
