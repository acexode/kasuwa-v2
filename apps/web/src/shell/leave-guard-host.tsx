'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { useConfirm } from './confirm';
import { hasLeaveGuards, isInAppNavigation } from '@/lib/leave-guard';

/** Asks before in-app navigation (link clicks, back/forward) while a screen has unsaved changes. Mount once. */
export function LeaveGuardHost() {
  const t = useTranslations('common');
  const confirm = useConfirm();
  useEffect(() => {
    const ask = () => confirm({ title: t('leavePrompt'), confirmLabel: t('leave'), cancelLabel: t('stay'), danger: true });
    const onClick = (e: MouseEvent) => {
      if (!hasLeaveGuards() || e.defaultPrevented) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || !isInAppNavigation(a, e, window.location.origin, window.location.href)) return;
      if (replaying) return;
      // Hold the click, ask in the app's own dialog, then replay it if the person chooses to leave.
      e.preventDefault();
      e.stopPropagation();
      void ask().then((ok) => { if (!ok) return; replaying = true; try { a.click(); } finally { replaying = false; } });
    };
    let replaying = false;
    let leaving = false;
    let restoring = false;
    const onPop = (e: PopStateEvent) => {
      if (restoring) { restoring = false; e.stopImmediatePropagation(); return; }
      if (leaving) { leaving = false; return; }
      if (!hasLeaveGuards()) return;
      // Hold the step back: return to where the person was, ask, and only then go back for real.
      e.stopImmediatePropagation();
      restoring = true;
      window.history.go(1);
      void ask().then((ok) => { if (!ok) return; leaving = true; window.history.go(-1); });
    };
    // Capture so these run before the router's own handlers.
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPop, true);
    return () => { document.removeEventListener('click', onClick, true); window.removeEventListener('popstate', onPop, true); };
  }, [t, confirm]);
  return null;
}
