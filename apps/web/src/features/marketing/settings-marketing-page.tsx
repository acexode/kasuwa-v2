'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { EmptyState, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { Surface } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { Labelled, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { useMk, useMkAction } from './hooks';

const CHANNELS = ['whatsapp', 'sms', 'email', 'events_ads'] as const;
type Channel = (typeof CHANNELS)[number];
type Settings = { defaultFromName: string | null; defaultFromEmail: string | null; frequencyCapEnabled: boolean; frequencyCapMax: number; windowDays: number; budgets: Record<Channel, string | null>; spentMinor: Record<Channel, string>; currencyCode: string };
type Draft = { cap: { enabled: boolean; max: string }; sender: { name: string; email: string }; budgets: Record<Channel, string> };

/** Whole currency units shown in the field, from the minor units stored. */
const toMajor = (minor: string | null): string => (minor ? String(Number(minor) / 100) : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Blank means no budget for the channel. */
const toMinor = (major: string): string | null => {
  const n = Math.round(Number(major.replace(/,/g, '')) * 100);
  return Number.isFinite(n) && n > 0 ? String(n) : null;
};
const fromSettings = (s: Settings): Draft => ({
  cap: { enabled: s.frequencyCapEnabled, max: String(s.frequencyCapMax) },
  sender: { name: s.defaultFromName ?? '', email: s.defaultFromEmail ?? '' },
  budgets: Object.fromEntries(CHANNELS.map((c) => [c, toMajor(s.budgets[c])])) as Record<Channel, string>,
});

/** Settings → Marketing: how often one person can be messaged, the default sender and the optional monthly budget per channel. Admins only. */
export function SettingsMarketingPage() {
  const t = useTranslations('mktD.settings');
  const ti = useTranslations('intg.marketing');
  const f = useFormat();
  const locale = useLocale();
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('MARKETING_MANAGE') ?? false;
  const settings = useMk<Settings>(isAdmin ? '/marketing/settings' : null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState('');

  useEffect(() => {
    if (!settings.data) return;
    const d = fromSettings(settings.data);
    setDraft(d);
    setBase(JSON.stringify(d));
  }, [settings.data]);

  const cap = draft?.cap;
  const max = Number(cap?.max);
  const sender = draft?.sender ?? { name: '', email: '' };
  const emailOk = !sender.email.trim() || EMAIL.test(sender.email.trim());
  const valid = !!draft && Number.isInteger(max) && max >= 1 && max <= 50 && emailOk;
  const dirty = !!draft && JSON.stringify(draft) !== base;
  const save = useMkAction(() => api.put('/marketing/settings', { frequencyCapEnabled: cap!.enabled, frequencyCapMax: max, budgets: Object.fromEntries(CHANNELS.map((c) => [c, toMinor(draft!.budgets[c])])), defaultFromName: sender.name.trim() || null, defaultFromEmail: sender.email.trim() || null }), { success: t('saved') });
  const cur = settings.data?.currencyCode ?? '';
  const patch = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const monthName = userDateTimeFormat(locale, { month: 'long' }).format(new Date());

  const aside = isAdmin && draft ? (
    <Surface className="flex flex-col gap-4 p-5">
      <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{ti('budgets', { month: monthName })}</span>
      {CHANNELS.map((c) => {
        const spent = Number(settings.data?.spentMinor[c] ?? 0);
        const budget = settings.data?.budgets[c];
        return (
          <div key={c} className="flex flex-col gap-1.5 border-b border-divider pb-4 last:border-b-0 last:pb-0">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-semibold">{t(`budget.channel.${c}`)}</span>
              {budget ? <span className="text-[12px] text-slate tabular-nums">{ti('of', { amount: f.money({ amountMinor: budget, currencyCode: cur || 'NGN' }) })}</span> : null}
            </div>
            <span className="text-[18px] font-semibold tabular-nums">{c === 'email' && spent === 0 ? ti('noCost') : f.money({ amountMinor: String(spent), currencyCode: cur || 'NGN' })}</span>
            <span className="sr-only">{t('budget.spent', { amount: f.money({ amountMinor: String(spent), currencyCode: cur || 'NGN' }) })}</span>
            <YouInput aria-label={t(`budget.channel.${c}`)} inputMode="decimal" className="!h-8 !text-[13px]" placeholder={t('budget.none')} value={draft.budgets[c]} onChange={(e) => patch({ budgets: { ...draft.budgets, [c]: e.target.value.replace(/[^\d.,]/g, '') } })} />
          </div>
        );
      })}
      <span className="text-[12px] leading-normal text-slate">{t('budget.hint', { currency: cur })} {t('budget.note')}</span>
    </Surface>
  ) : undefined;

  return (
    <SettingsPage wide title={t('title')} description={ti('description')} aside={aside}>
      {profile.isPending || (isAdmin && !draft) ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <Surface className="p-6"><EmptyState title={t('adminOnly')} /></Surface>
      ) : draft && cap ? (
        <>
          <SettingsCard>
            <SettingsBlock title={ti('often.title')} description={ti('often.hint')}>
              <ToggleRow title={t('cap.enabled')} hint={t('cap.hint')} checked={cap.enabled} onChange={(c) => patch({ cap: { ...cap, enabled: c } })} />
              {cap.enabled ? (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-40"><Labelled label={t('cap.max')} error={Number.isInteger(max) && max >= 1 && max <= 50 ? undefined : t('cap.invalid')}>{(id) => <YouInput id={id} inputMode="numeric" value={cap.max} onChange={(e) => patch({ cap: { ...cap, max: e.target.value.replace(/\D/g, '').slice(0, 2) } })} />}</Labelled></div>
                  <span className="pb-2.5 text-md text-slate-strong">{t('cap.window', { days: settings.data?.windowDays ?? 7 })}</span>
                </div>
              ) : <span className="text-md text-slate-strong">{t('cap.off')}</span>}
              <span className="text-[13px] leading-normal text-slate">{t('cap.transactional')}</span>
              <span className="text-[13px] leading-normal text-slate">{t('cap.eventReminders')}</span>
            </SettingsBlock>
            <SettingsBlock title={t('sender.title')} description={t('sender.hint')}>
              <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                <Labelled label={t('sender.name')}>{(id) => <YouInput id={id} value={sender.name} maxLength={120} placeholder={t('sender.namePlaceholder')} onChange={(e) => patch({ sender: { ...sender, name: e.target.value } })} />}</Labelled>
                <Labelled label={t('sender.email')} error={emailOk ? undefined : t('sender.invalid')}>{(id) => <YouInput id={id} type="email" value={sender.email} placeholder="news@yourcompany.com" aria-invalid={!emailOk} onChange={(e) => patch({ sender: { ...sender, email: e.target.value } })} />}</Labelled>
              </div>
              <span className="text-[13px] leading-normal text-slate">{t('sender.note')}</span>
            </SettingsBlock>
            <SettingsBlock title={ti('when.title')} description={ti('when.hint')}>
              <span className="text-[13px] leading-normal text-slate">{ti('when.notYet')}</span>
            </SettingsBlock>
          </SettingsCard>
          <SaveBar dirty={dirty} saving={save.isPending} summary={ti('summary')} onSave={() => { if (valid) save.mutate(undefined); }} onDiscard={() => setDraft(JSON.parse(base) as Draft)} />
        </>
      ) : null}
    </SettingsPage>
  );
}
