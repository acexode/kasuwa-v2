'use client';

import { useEffect } from 'react';
import { registerLeaveGuard } from './leave-guard';
import { usePreferences } from './preferences';

/**
 * App preferences > "Ask before leaving a page with unsaved changes": while `dirty`, the browser asks before a reload
 * or tab close, and the guard host asks before in-app links and the back button.
 */
export function useLeaveGuard(dirty: boolean) {
  const { confirmLeave } = usePreferences();
  useEffect(() => {
    if (!dirty || !confirmLeave) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    const unregister = registerLeaveGuard();
    return () => { window.removeEventListener('beforeunload', warn); unregister(); };
  }, [dirty, confirmLeave]);
}
