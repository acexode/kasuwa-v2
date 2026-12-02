'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Banner, Skeleton } from '@kasuwa/ui';
import { errMessage } from './portal-context';
import { portalFetch } from './portal-client';

/**
 * Where the identity provider sends the browser back. The state must match the one this browser stored when it left,
 * which stops a code from someone else's sign-in attempt being used here.
 */
export function SsoCallback({ tenant, portal, onToken }: { tenant: string; portal: string; onToken: (t: string) => void }) {
  const t = useTranslations('portal.signIn');
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const q = new URLSearchParams(window.location.search);
    const code = q.get('code');
    const state = q.get('state');
    let stored: string | null = null;
    const key = `kasuwa.portal.sso.${tenant}.${portal}`;
    try {
      stored = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
    } catch { /* treated as a mismatch below */ }
    if (q.get('error') || !code || !state || stored !== state) {
      setError(t('ssoFailed'));
      return;
    }
    portalFetch<{ data: { accessToken: string } }>(`/portal/public/${encodeURIComponent(tenant)}/${encodeURIComponent(portal)}/sso/callback`, { method: 'POST', body: { code, state } })
      .then((r) => onToken(r.data.accessToken))
      .catch((e) => setError(errMessage(e, t('ssoFailed'))));
  }, [tenant, portal, onToken, t]);
  return error ? <div className="flex flex-col gap-3"><Banner tone="danger">{error}</Banner><a className="text-sm font-semibold text-[var(--t-brand)]" href={`/portal/${encodeURIComponent(tenant)}/${encodeURIComponent(portal)}`}>{t('backToSignIn')}</a></div> : <Skeleton className="h-24" />;
}
