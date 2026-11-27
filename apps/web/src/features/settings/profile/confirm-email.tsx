'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Banner, Button } from '@kasuwa/ui';
import { api } from '@/lib/api';

/** Landing page for the link mailed to a new address (`/confirm-email/[token]`). Confirming is an explicit click so link scanners cannot burn the token. */
export function ConfirmEmail({ token }: { token: string }) {
  const t = useTranslations('auth.emailConfirm');
  const [state, setState] = useState<{ status: 'idle' | 'busy' | 'failed' } | { status: 'done'; email: string }>({ status: 'idle' });
  const confirm = async () => {
    setState({ status: 'busy' });
    try {
      const r = await api.post<{ data: { email: string } }>('/auth/email-change/confirm', { token });
      setState({ status: 'done', email: r.data.email });
    } catch {
      setState({ status: 'failed' });
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      {state.status === 'done' ? (
        <>
          <Banner tone="success">{t('done', { email: state.email })}</Banner>
          <Link href="/sign-in" className="text-base font-medium text-primary hover:underline">{t('signIn')}</Link>
        </>
      ) : (
        <>
          {state.status === 'failed' && <Banner tone="danger">{t('failed')}</Banner>}
          <p className="text-base text-fg-muted">{t('intro')}</p>
          <Button variant="primary" size="lg" loading={state.status === 'busy'} disabled={state.status === 'failed'} onClick={() => void confirm()}>{t('confirm')}</Button>
        </>
      )}
    </div>
  );
}
