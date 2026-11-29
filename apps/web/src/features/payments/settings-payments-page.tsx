'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, EmptyState, Field, Input, Select, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useCommerceAction, useCommerceGet } from '@/features/catalog/commerce';
import { Crumbs, Pill, RelayHeader, RelayPage, SideCard } from '@/features/relay/relay-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { providerLabel } from './util';

type Provider = { provider: string; configured: boolean; isActive: boolean; publicKey: string | null };
const PROVIDERS = ['paystack', 'flutterwave', 'log'] as const;

/** Settings → Payments: gateway keys and webhook addresses. Admins only; the working Payments page only shows connection status. */
export function SettingsPaymentsPage() {
  const t = useTranslations('payments');
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('COMMERCE_ADMIN') ?? false;
  const providers = useCommerceGet<Provider[]>('/payments/providers', isAdmin);
  const [provider, setProvider] = useState<string>('paystack');
  const [secret, setSecret] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const save = useCommerceAction(() => api.put(`/payments/providers/${provider}`, { secret, publicKey: publicKey || undefined }), { success: t('settings.saved'), onDone: () => { setSecret(''); setPublicKey(''); } });
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return (
    <RelayPage>
      <Crumbs items={[t('settings.crumb'), t('settings.title')]} />
      <RelayHeader title={t('settings.title')} subtitle={t('settings.hint')} />
      {profile.isPending ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <EmptyState title={t('settings.adminOnly')} />
      ) : (
        <div className="grid max-w-[720px] gap-5">
          <SideCard title={t('providers.title')}>
            {PROVIDERS.map((p) => {
              const row = providers.data?.find((x) => x.provider === p);
              return (
                <div key={p} className="flex flex-col gap-1 border-b border-divider pb-3 last:border-b-0 last:pb-0">
                  <div className="flex min-h-8 items-center gap-3 text-md">
                    <span className="flex-1 font-medium">{providerLabel(p)}</span>
                    <Pill tone={row?.configured ? 'jade' : 'neutral'}>{row?.configured ? t('settings.connected') : t('settings.notConfigured')}</Pill>
                  </div>
                  {p !== 'log' && <span className="text-[13px] text-slate">{t('settings.webhook')}: <code className="font-mono">{`${origin}/api/v1/payments/webhooks/${p}/${getTenant()}`}</code></span>}
                </div>
              );
            })}
          </SideCard>
          <SideCard title={t('settings.save')}>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('settings.provider')}>{(id) => <Select id={id} value={provider} onValueChange={setProvider} options={PROVIDERS.map((p) => ({ value: p, label: providerLabel(p) }))} />}</Field>
              <Field label={t('settings.secret')}>{(id) => <Input id={id} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Field>
              <Field label={t('settings.publicKey')}>{(id) => <Input id={id} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} />}</Field>
              <Button variant="primary" disabled={!secret || save.isPending} onClick={() => save.mutate(undefined)}>{t('settings.save')}</Button>
            </div>
          </SideCard>
        </div>
      )}
    </RelayPage>
  );
}
