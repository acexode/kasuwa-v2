'use client';

import { useEffect, useState } from 'react';
import { cn } from '@kasuwa/ui';

/** Initials in a round disc; `size` is 24, 28 or 48 pixels as the call centre designs use them. `dark` is the obsidian podium card. */
export function Disc({ name, size = 28, dark }: { name: string; size?: 24 | 28 | 40 | 48; dark?: boolean }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
  const dim = { 24: 'size-6 text-[12px]', 28: 'size-7 text-[12px]', 40: 'size-10 text-base', 48: 'size-12 text-base' }[size];
  return <span aria-hidden title={name} className={cn('flex flex-none items-center justify-center rounded-full font-semibold', dim, dark ? 'bg-rail-disc text-rail-text-strong' : 'bg-divider text-slate-strong')}>{letters}</span>;
}

/** A clock that re-renders every `ms`. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** m:ss, or h:mm:ss from an hour up. */
export function clock(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined) return '—';
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** The first word of a name: "Emeka Nwosu" becomes "Emeka". */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;
