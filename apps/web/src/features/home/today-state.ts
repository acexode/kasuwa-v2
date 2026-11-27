'use client';

import { useCallback, useEffect, useState } from 'react';
import { activeSnoozes, type Snoozes } from './today-model';

/**
 * Snoozes and "done" marks for rows that have no server-side home (conversations, deals) live on this device,
 * per workspace. Dismissals expire at midnight so a deal that is still stuck tomorrow comes back.
 */
type Stored = { day: string; dismissed: string[]; snoozes: Snoozes };

const key = (tenant: string) => `kasuwa.today.${tenant}`;
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function readStored(tenant: string, now: Date): Stored {
  try {
    const raw = JSON.parse(localStorage.getItem(key(tenant)) ?? 'null') as Partial<Stored> | null;
    const snoozes = activeSnoozes(raw?.snoozes ?? {}, now);
    return { day: dayKey(now), dismissed: raw?.day === dayKey(now) ? (raw.dismissed ?? []) : [], snoozes };
  } catch {
    return { day: dayKey(now), dismissed: [], snoozes: {} };
  }
}

export function useTodayLocal(tenant: string) {
  const [stored, setStored] = useState<Stored>({ day: '', dismissed: [], snoozes: {} });
  useEffect(() => setStored(readStored(tenant, new Date())), [tenant]);

  const commit = useCallback((fn: (s: Stored) => Stored) => {
    setStored((cur) => {
      const next = fn(cur);
      try { localStorage.setItem(key(tenant), JSON.stringify(next)); } catch { /* storage blocked */ }
      return next;
    });
  }, [tenant]);

  return {
    dismissed: new Set(stored.dismissed),
    snoozes: stored.snoozes,
    dismiss: (id: string) => commit((s) => ({ ...s, dismissed: [...new Set([...s.dismissed, id])] })),
    restore: (id: string) => commit((s) => { const rest = Object.fromEntries(Object.entries(s.snoozes).filter(([k]) => k !== id)); return { ...s, dismissed: s.dismissed.filter((x) => x !== id), snoozes: rest }; }),
    snooze: (id: string, until: Date) => commit((s) => ({ ...s, snoozes: { ...s.snoozes, [id]: until.toISOString() } })),
  };
}

export const layoutOverride = (): string | null => {
  try { return localStorage.getItem('kasuwa.today.layout'); } catch { return null; }
};
