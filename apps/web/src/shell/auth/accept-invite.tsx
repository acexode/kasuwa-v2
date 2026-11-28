'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Skeleton } from '@kasuwa/ui';
import { AuthHeading, authPrimary, authSecondary } from './auth-split';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { ItemResponse } from '@/lib/contracts';

type Kind = 'invite' | 'join';

/**
 * Landing page for an emailed invitation (`/invite/[token]`) or the workspace's public link (`/join/[token]`).
 * Signed-out visitors are sent through sign-in or sign-up and come straight back; signed-in users confirm and join.
 */
export function AcceptInvite({ kind, token }: { kind: Kind; token: string }) {
  const t = useTranslations('auth.invite');
  const { state, refreshMe } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = encodeURIComponent(`/${kind}/${token}`);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const path = kind === 'invite' ? '/invitations/accept' : '/invitations/accept-public';
      const r = await api.post<ItemResponse<{ tenantId: string; memberId: string }>>(path, { token });
      const me = await refreshMe();
      const slug = me?.memberships.find((m) => m.tenantId === r.data.tenantId)?.slug ?? me?.memberships[0]?.slug;
      router.replace(slug ? `/${slug}` : '/create-workspace');
    } catch (e) {
      setError(e instanceof ApiError ? (e.detail ?? e.title) : t('failed'));
      setBusy(false);
    }
  };

  if (state.status === 'loading') return <Skeleton className="h-24 w-full" />;

  const row = (label: string, value: string, first?: boolean) => (
    <div className={`grid grid-cols-[110px_minmax(0,1fr)] gap-3 px-3.5 py-3 text-sm ${first ? '' : 'border-t border-divider'}`}>
      <span className="text-slate">{label}</span>
      <span>{value}</span>
    </div>
  );

  return (
    <>
      <AuthHeading title={t(kind === 'invite' ? 'inviteTitle' : 'joinTitle')} sub={t(kind === 'invite' ? 'inviteSub' : 'joinSub')} />
      {error && <p role="alert" className="m-0 rounded-nav bg-danger-subtle px-3.5 py-3 text-[13px] leading-normal text-status-critical-text">{error}</p>}
      {state.status === 'authenticated' ? (
        <>
          <div className="flex flex-col rounded-control shadow-[inset_0_0_0_1px_var(--k-ring)]">
            {row(t('yourEmail'), state.me.user.email, true)}
          </div>
          <Button variant="primary" loading={busy} onClick={() => void accept()} className={authPrimary}>{t('accept')}</Button>
          <span className="text-[13px] text-slate">{t('wrongAccount')}</span>
        </>
      ) : (
        <>
          <p className="m-0 text-[15px] text-slate-strong">{t('signInFirst')}</p>
          <Button variant="primary" onClick={() => router.push(`/sign-in?next=${back}`)} className={authPrimary}>{t('signIn')}</Button>
          <Button variant="secondary" onClick={() => router.push(`/sign-up?next=${back}`)} className={authSecondary}>{t('signUp')}</Button>
        </>
      )}
    </>
  );
}
