'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button } from '@kasuwa/ui';
import { useAuth } from '@/lib/auth';
import { stopImpersonation, useImpersonationState } from '@/lib/impersonation';

/** Sticky strip shown for the whole time an admin is acting as another member. */
export function ImpersonationBanner() {
  const t = useTranslations('shell.impersonation');
  const s = useImpersonationState();
  const qc = useQueryClient();
  const { refreshMe } = useAuth();
  const [now, setNow] = useState(() => Date.now());
  const expires = s ? new Date(s.expiresAt).getTime() : 0;

  useEffect(() => {
    if (!s) return;
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [s]);
  useEffect(() => {
    if (s && now >= expires) void stopImpersonation(qc, refreshMe, { remote: false });
  }, [s, now, expires, qc, refreshMe]);

  if (!s) return null;
  const minutes = Math.max(0, Math.ceil((expires - now) / 60_000));
  return (
    <div role="alert" className="z-sticky flex shrink-0 items-center justify-center gap-3 border-b border-warning bg-warning-subtle px-3 py-1.5 text-sm font-medium text-fg">
      <span>{t('viewingAs', { name: s.targetName })} · {t('minutesLeft', { minutes })}</span>
      <Button size="sm" variant="secondary" onClick={() => void stopImpersonation(qc, refreshMe)}>{t('stop')}</Button>
    </div>
  );
}
