'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Banner, Button, Skeleton } from '@kasuwa/ui';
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

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t(kind === 'invite' ? 'inviteTitle' : 'joinTitle')}</h2>
      {error && <Banner tone="danger">{error}</Banner>}
      {state.status === 'authenticated' ? (
        <>
          <p className="text-base text-fg-muted">{t('signedInAs', { email: state.me.user.email })}</p>
          <Button variant="primary" size="lg" loading={busy} onClick={() => void accept()}>{t('accept')}</Button>
          <p className="text-center text-sm text-fg-muted">{t('wrongAccount')}</p>
        </>
      ) : (
        <>
          <p className="text-base text-fg-muted">{t('signInFirst')}</p>
          <Button variant="primary" size="lg" onClick={() => router.push(`/sign-in?next=${back}`)}>{t('signIn')}</Button>
          <Button variant="secondary" size="lg" onClick={() => router.push(`/sign-up?next=${back}`)}>{t('signUp')}</Button>
        </>
      )}
    </div>
  );
}
