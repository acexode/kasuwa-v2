'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { DatePicker, EmptyState, Skeleton } from '@kasuwa/ui';
import { useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useFormat } from '@/lib/preferences';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { Surface, relPrimary } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { Labelled, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { useMk, useMkAction } from './hooks';

const CHANNELS = ['whatsapp', 'sms', 'email', 'events_ads'] as const;
type Channel = (typeof CHANNELS)[number];
type Settings = { blockedWeekdays: number[]; blockedDates: string[]; defaultFromName: string | null; defaultFromEmail: string | null; frequencyCapEnabled: boolean; frequencyCapMax: number; windowDays: number; budgets: Record<Channel, string | null>; spentMinor: Record<Channel, string>; currencyCode: string };
type Draft = { blockedWeekdays: number[]; blockedDates: string[]; cap: { enabled: boolean; max: string }; sender: { name: string; email: string }; budgets: Record<Channel, string> };

/** Whole currency units shown in the field, from the minor units stored. */
const toMajor = (minor: string | null): string => (minor ? String(Number(minor) / 100) : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Blank means no budget for the channel. */
const toMinor = (major: string): string | null => {
  const n = Math.round(Number(major.replace(/,/g, '')) * 100);
  return Number.isFinite(n) && n > 0 ? String(n) : null;
};
const fromSettings = (s: Settings): Draft => ({
  blockedWeekdays: s.blockedWeekdays ?? [],
  blockedDates: s.blockedDates ?? [],
  cap: { enabled: s.frequencyCapEnabled, max: String(s.frequencyCapMax) },
  sender: { name: s.defaultFromName ?? '', email: s.defaultFromEmail ?? '' },
  budgets: Object.fromEntries(CHANNELS.map((c) => [c, toMajor(s.budgets[c])])) as Record<Channel, string>,
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Whole days to hold marketing back (weekdays and one-off dates), and the workspace's own opt-out words. The opt-out words save on their own. */
function OptOutWords() {
  const t = useTranslations('intg.marketing.words');
  const qc = useQueryClient();
  const list = useMk<{ custom: string[]; all: string[] }>('/marketing/optouts/keywords');
  const [word, setWord] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'marketing') });
  const add = useMkAction((w: string) => api.post('/marketing/optouts/keywords', { keyword: w }), { onDone: () => { setWord(''); refresh(); } });
  const remove = useMkAction((w: string) => api.delete(`/marketing/optouts/keywords/${encodeURIComponent(w)}`), { onDone: refresh });
  const custom = list.data?.custom ?? [];
  const ok = word.trim().length >= 2 && !custom.includes(word.trim().toLowerCase());
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[14px] font-medium">{t('title')}</span>
      <span className="text-[13px] leading-normal text-slate">{t('hint')}</span>
      <div className="flex flex-wrap gap-2">
        {custom.map((w) => (
          <span key={w} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-sunken pl-3 pr-1.5 text-[13px]">{w}
            <button type="button" aria-label={t('remove', { word: w })} className="flex size-5 items-center justify-center rounded-full border-0 bg-transparent text-slate outline-none hover:bg-divider focus-visible:ring-2 focus-visible:ring-focus" onClick={() => remove.mutate(w)}>×</button>
          </span>
        ))}
        {custom.length === 0 ? <span className="text-[13px] text-slate">{t('none')}</span> : null}
      </div>
      <div className="flex items-end gap-2">
        <div className="w-56"><Labelled label={t('add')}>{(id) => <YouInput id={id} maxLength={40} value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && ok) { e.preventDefault(); add.mutate(word.trim()); } }} />}</Labelled></div>
        <button type="button" className={relPrimary} disabled={!ok || add.isPending} onClick={() => add.mutate(word.trim())}>{t('addButton')}</button>
      </div>
    </div>
  );
}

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
  const save = useMkAction(() => api.put('/marketing/settings', { frequencyCapEnabled: cap!.enabled, frequencyCapMax: max, budgets: Object.fromEntries(CHANNELS.map((c) => [c, toMinor(draft!.budgets[c])])), blockedWeekdays: draft!.blockedWeekdays, blockedDates: draft!.blockedDates, defaultFromName: sender.name.trim() || null, defaultFromEmail: sender.email.trim() || null }), { success: t('saved') });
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
              <span className="text-[13px] leading-normal text-slate">{ti('when.quiet')}</span>
              <div className="flex flex-col gap-2">
                <span className="text-[14px] font-medium">{ti('when.days')}</span>
                <span className="text-[13px] leading-normal text-slate">{ti('when.daysHint')}</span>
                <div className="flex flex-wrap gap-2" role="group" aria-label={ti('when.days')}>
                  {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                    const on = draft.blockedWeekdays.includes(d);
                    return (
                      <button key={d} type="button" aria-pressed={on} onClick={() => patch({ blockedWeekdays: on ? draft.blockedWeekdays.filter((x) => x !== d) : [...draft.blockedWeekdays, d].sort() })}
                        className={`inline-flex h-8 items-center rounded-full border-0 px-3.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-focus ${on ? 'bg-champagne-tint text-champagne-text' : 'bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}>{ti(`when.weekday.${d}`)}</button>
                    );
                  })}
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-[14px] font-medium">{ti('when.dates')}</span>
                <span className="text-[13px] leading-normal text-slate">{ti('when.datesHint')}</span>
                <div className="flex flex-wrap gap-2">
                  {draft.blockedDates.map((d) => (
                    <span key={d} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-sunken pl-3 pr-1.5 text-[13px] tabular-nums">{d}
                      <button type="button" aria-label={ti('when.removeDate', { date: d })} className="flex size-5 items-center justify-center rounded-full border-0 bg-transparent text-slate outline-none hover:bg-divider focus-visible:ring-2 focus-visible:ring-focus" onClick={() => patch({ blockedDates: draft.blockedDates.filter((x) => x !== d) })}>×</button>
                    </span>
                  ))}
                </div>
                <div className="w-48"><Labelled label={ti('when.addDate')}>{(id) => <DatePicker id={id} value={null} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={ti('when.addDate')} onValueChange={(v) => { if (v && DATE_RE.test(v) && !draft.blockedDates.includes(v)) patch({ blockedDates: [...draft.blockedDates, v].sort() }); }} />}</Labelled></div>
              </div>
              <OptOutWords />
            </SettingsBlock>
          </SettingsCard>
          <SaveBar dirty={dirty} canSave={valid} saving={save.isPending} summary={ti('summary')} onSave={() => { if (valid) save.mutate(undefined); }} onDiscard={() => setDraft(JSON.parse(base) as Draft)} />
        </>
      ) : null}
    </SettingsPage>
  );
}
