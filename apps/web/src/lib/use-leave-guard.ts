'use client';

import { useEffect } from 'react';
import { usePreferences } from './preferences';

/** App preferences > "Ask before leaving a page with unsaved changes": the browser asks before a reload or tab close while `dirty`. */
export function useLeaveGuard(dirty: boolean) {
  const { confirmLeave } = usePreferences();
  useEffect(() => {
    if (!dirty || !confirmLeave) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, confirmLeave]);
}
