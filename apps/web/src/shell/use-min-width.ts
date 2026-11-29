'use client';

import { useEffect, useState } from 'react';

/** True while the viewport is at least `px` wide. Starts true (desktop) until measured; false-y environments without matchMedia stay true. */
export function useMinWidth(px: number): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(`(min-width: ${px}px)`);
    const update = () => setOn(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [px]);
  return on;
}
