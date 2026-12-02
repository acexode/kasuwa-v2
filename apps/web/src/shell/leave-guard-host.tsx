'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { hasLeaveGuards, isInAppNavigation } from '@/lib/leave-guard';

/** Asks before in-app navigation (link clicks, back/forward) while a screen has unsaved changes. Mount once. */
export function LeaveGuardHost() {
  const t = useTranslations('common');
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!hasLeaveGuards() || e.defaultPrevented) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || !isInAppNavigation(a, e, window.location.origin, window.location.href)) return;
      if (!window.confirm(t('leavePrompt'))) { e.preventDefault(); e.stopPropagation(); }
    };
    let restoring = false;
    const onPop = (e: PopStateEvent) => {
      if (restoring) { restoring = false; e.stopImmediatePropagation(); return; }
      if (!hasLeaveGuards() || window.confirm(t('leavePrompt'))) return;
      // Cancelled: swallow the event and step back to where the user was.
      e.stopImmediatePropagation();
      restoring = true;
      window.history.go(1);
    };
    // Capture so these run before the router's own handlers.
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPop, true);
    return () => { document.removeEventListener('click', onClick, true); window.removeEventListener('popstate', onPop, true); };
  }, [t]);
  return null;
}
