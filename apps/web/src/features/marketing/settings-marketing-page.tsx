'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { EmptyState, Field, Input, Skeleton, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { Crumbs, RelayHeader, RelayPage, SideCard, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useMk, useMkAction } from './hooks';

const CHANNELS = ['whatsapp', 'sms', 'email', 'events_ads'] as const;
type Channel = (typeof CHANNELS)[number];
type Settings = { frequencyCapEnabled: boolean; frequencyCapMax: number; windowDays: number; budgets: Record<Channel, string | null>; spentMinor: Record<Channel, string>; currencyCode: string };

/** Whole currency units shown in the field, from the minor units stored. */
const toMajor = (minor: string | null): string => (minor ? String(Number(minor) / 100) : '');
/** Blank means no budget for the channel. */
const toMinor = (major: string): string | null => {
  const n = Math.round(Number(major.replace(/,/g, '')) * 100);
  return Number.isFinite(n) && n > 0 ? String(n) : null;
};

/** Settings → Marketing: how often one person can be messaged, and the optional monthly budget per channel. Admins only. */
export function SettingsMarketingPage() {
  const t = useTranslations('mktD.settings');
  const f = useFormat();
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('MARKETING_MANAGE') ?? false;
  const settings = useMk<Settings>(isAdmin ? '/marketing/settings' : null);
  const [cap, setCap] = useState<{ enabled: boolean; max: string } | null>(null);
  const [budgets, setBudgets] = useState<Record<Channel, string>>({ whatsapp: '', sms: '', email: '', events_ads: '' });

  useEffect(() => {
    const s = settings.data;
    if (!s) return;
    setCap({ enabled: s.frequencyCapEnabled, max: String(s.frequencyCapMax) });
    setBudgets(Object.fromEntries(CHANNELS.map((c) => [c, toMajor(s.budgets[c])])) as Record<Channel, string>);
  }, [settings.data]);

  const max = Number(cap?.max);
  const valid = !!cap && Number.isInteger(max) && max >= 1 && max <= 50;
  const save = useMkAction(() => api.put('/marketing/settings', { frequencyCapEnabled: cap!.enabled, frequencyCapMax: max, budgets: Object.fromEntries(CHANNELS.map((c) => [c, toMinor(budgets[c])])) }), { success: t('saved') });
  const cur = settings.data?.currencyCode ?? '';

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      <RelayHeader title={t('title')} subtitle={t('hint')} />
      {profile.isPending || (isAdmin && !cap) ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <EmptyState title={t('adminOnly')} />
      ) : (
        <div className="grid max-w-[720px] gap-5">
          <SideCard title={t('cap.title')} action={<Switch aria-label={t('cap.enabled')} checked={cap!.enabled} onCheckedChange={(c) => setCap({ ...cap!, enabled: c })} />}>
            <span className="text-[13px] leading-normal text-slate">{t('cap.hint')}</span>
            {cap!.enabled ? (
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-28"><Field label={t('cap.max')} error={valid ? undefined : t('cap.invalid')}>{(id) => <Input id={id} inputMode="numeric" value={cap!.max} onChange={(e) => setCap({ ...cap!, max: e.target.value.replace(/\D/g, '').slice(0, 2) })} />}</Field></div>
                <span className="pb-2 text-md text-slate-strong">{t('cap.window', { days: settings.data?.windowDays ?? 7 })}</span>
              </div>
            ) : <span className="text-md text-slate-strong">{t('cap.off')}</span>}
            <span className="text-[13px] leading-normal text-slate">{t('cap.transactional')}</span>
          </SideCard>
          <SideCard title={t('budget.title')}>
            <span className="text-[13px] leading-normal text-slate">{t('budget.hint', { currency: cur })}</span>
            <div className="flex flex-col gap-3">
              {CHANNELS.map((c) => {
                const spent = Number(settings.data?.spentMinor[c] ?? 0);
                return (
                  <div key={c} className="flex flex-wrap items-end gap-3 border-b border-divider pb-3 last:border-b-0">
                    <div className="w-48"><Field label={t(`budget.channel.${c}`)}>{(id) => <Input id={id} inputMode="decimal" placeholder={t('budget.none')} value={budgets[c]} onChange={(e) => setBudgets({ ...budgets, [c]: e.target.value.replace(/[^\d.,]/g, '') })} />}</Field></div>
                    <span className="pb-2 text-[13px] text-slate tabular-nums">{t('budget.spent', { amount: f.money({ amountMinor: String(spent), currencyCode: cur || 'NGN' }) })}</span>
                  </div>
                );
              })}
            </div>
            <span className="text-[13px] leading-normal text-slate">{t('budget.note')}</span>
          </SideCard>
          <div className="flex gap-2">
            <button type="button" className={relPrimary} disabled={!valid || save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</button>
            <button type="button" className={relBtn} disabled={!settings.data} onClick={() => settings.refetch()}>{t('reset')}</button>
          </div>
        </div>
      )}
    </RelayPage>
  );
}
