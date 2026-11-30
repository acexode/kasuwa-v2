'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { DropdownMenu, PaperPlaneIcon, PlusIcon, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { relChip } from '@/features/relay/relay-ui';
import { StatCards, type StatItem } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { AsideCard, Labelled, LabelledSelect, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { countryParts, COUNTRY_ZONE, CpCard, zoneLabel, minutesOf } from './cp-ui';
import { useData, useDo } from './hooks';

export type ComplianceSettings = {
  optInMode: boolean; defaultCountry: string; defaultTimezone: string; regime: string;
  quietHours: Record<string, { start?: string; end?: string; timeZone?: string }>; dsarDays: Record<string, number>;
};
export type ConsentSummary = {
  contacts: number; whatsappOptIn: number; smsOptIn: number; noConsentRecord: number;
  sources: { source: string; count: number }[];
  dnd: { total: number; ncc: number; customerRequest: number; tenant: number; lastNccAt: string | null };
};

export const COUNTRIES = Object.keys(COUNTRY_ZONE);
const REGIMES = ['NDPA', 'POPIA', 'KENYA_DPA'];
const DEFAULT_START = '08:00';
const DEFAULT_END = '20:00';
const BASES = [['marketing', 'consent'], ['service', 'contract'], ['transactional', 'legalObligation'], ['followUp', 'legitimateInterest']] as const;
const AXIS = [0, 6, 12, 18, 24];

/** Whole-percent share, 0 when there is nobody to divide by. */
export const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** One country's window as a bar over a 24 hour track. */
export function WindowBar({ start, end }: { start: string; end: string }) {
  const a = Math.min(minutesOf(start, 480), 1440);
  const b = Math.min(Math.max(minutesOf(end, 1200), a), 1440);
  return (
    <span aria-hidden className="relative block h-6 rounded-nav bg-surface-sunken">
      <span className="absolute inset-y-0 rounded-nav bg-jade-tint shadow-[inset_0_0_0_1px_var(--k-jade)]" style={{ left: `${(a / 1440) * 100}%`, width: `${((b - a) / 1440) * 100}%` }} />
    </span>
  );
}

/** Consent and quiet hours: the law you follow, why you may message, and when calls and messages may go out. */
export function ConsentPage() {
  const t = useTranslations('settingsCompliance');
  const locale = useLocale();
  const q = useData<ComplianceSettings>('/consent/settings');
  const sum = useData<ConsentSummary>('/consent/summary').data;
  const [saved, setSaved] = useState<ComplianceSettings | null>(null);
  const [draft, setDraft] = useState<ComplianceSettings | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => { if (q.data) { setSaved(q.data); setDraft(q.data); } }, [q.data]);
  const save = useDo((s: ComplianceSettings) => api.put('/consent/settings', s), { success: t('saved') });
  const dirty = useMemo(() => !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);

  const tiles: StatItem[] = [
    { key: 'contacts', label: t('consent.contacts'), value: sum ? sum.contacts.toLocaleString(locale) : '—', sub: t('consent.contactsSub') },
    { key: 'whatsapp', label: t('consent.whatsapp'), value: sum ? `${pct(sum.whatsappOptIn, sum.contacts)}%` : '—', sub: t('consent.people', { count: sum?.whatsappOptIn ?? 0 }) },
    { key: 'sms', label: t('consent.sms'), value: sum ? `${pct(sum.smsOptIn, sum.contacts)}%` : '—', sub: t('consent.smsSub', { count: sum?.smsOptIn ?? 0 }) },
    { key: 'none', label: t('consent.none'), value: sum ? sum.noConsentRecord.toLocaleString(locale) : '—', sub: t('consent.noneSub'), attention: !!sum && sum.noConsentRecord > 0 },
  ];

  const aside = (
    <AsideCard title={t('consent.sources')}>
      {sum && sum.sources.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('consent.sourcesEmpty')}</p> : null}
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {sum?.sources.map((s) => (
          <li key={s.source} className="flex items-baseline justify-between gap-3 text-[14px]">
            <span className="min-w-0 truncate text-slate-strong">{s.source}</span>
            <span className="font-semibold tabular-nums">{s.count.toLocaleString(locale)}</span>
          </li>
        ))}
      </ul>
      {/* Sending opt-in requests needs a broadcast to the people without a ledger row; that is not built yet, so the button stays off. */}
      <button type="button" disabled title={t('consent.optInSoon')} className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-nav border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink outline-none disabled:opacity-50">
        <PaperPlaneIcon size={16} aria-hidden />
        {t('consent.optInRequest', { count: sum?.noConsentRecord ?? 0 })}
      </button>
      <span className="text-[12px] text-slate">{t('consent.optInSoon')}</span>
    </AsideCard>
  );

  if (!draft || !saved) return <SettingsPage title={t('consent.title')} description={t('consent.description')} aside={aside}><Skeleton className="h-40" /></SettingsPage>;

  const set = (patch: Partial<ComplianceSettings>) => setDraft({ ...draft, ...patch });
  const zones = [...new Set([draft.defaultCountry, ...Object.keys(draft.quietHours).filter((c) => c !== '*')])];
  const win = (c: string) => ({ start: draft.quietHours[c]?.start ?? DEFAULT_START, end: draft.quietHours[c]?.end ?? DEFAULT_END });
  const setWin = (c: string, patch: { start?: string; end?: string }) => set({ quietHours: { ...draft.quietHours, [c]: { ...draft.quietHours[c], ...win(c), ...patch } } });
  const remove = (c: string) => { set({ quietHours: Object.fromEntries(Object.entries(draft.quietHours).filter(([k]) => k !== c)) }); setEditing(null); };
  const free = COUNTRIES.filter((c) => !zones.includes(c));
  const regimeOpts = REGIMES.map((r) => ({ value: r, label: t(`consent.regimes.${r}`) }));
  const countryOpts = COUNTRIES.map((c) => ({ value: c, label: countryParts(c, locale).name }));
  const changed = Object.keys(draft.quietHours).filter((c) => JSON.stringify(draft.quietHours[c]) !== JSON.stringify(saved.quietHours[c])).length;
  const summary = [draft.optInMode !== saved.optInMode || draft.regime !== saved.regime || draft.defaultCountry !== saved.defaultCountry ? t('consent.changeLaw') : null, changed ? t('consent.changeHours', { count: changed }) : null].filter(Boolean).join(' · ');

  return (
    <SettingsPage wide title={t('consent.title')} description={t('consent.description')} aside={aside}>
      <StatCards items={tiles} />
      <SettingsCard>
        <SettingsBlock title={t('consent.law')} description={t('consent.lawHelp')}>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <LabelledSelect label={t('consent.regime')} value={draft.regime} options={regimeOpts} onValueChange={(v) => set({ regime: v })} />
            <LabelledSelect label={t('consent.country')} value={draft.defaultCountry} options={countryOpts} onValueChange={(v) => set({ defaultCountry: v })} />
          </div>
          <ToggleRow title={t('consent.optIn')} hint={t('consent.optInHint')} checked={draft.optInMode} onChange={(v) => set({ optInMode: v })} />
        </SettingsBlock>
        <SettingsBlock title={t('consent.why')} description={t('consent.whyHelp')}>
          <div className="flex flex-col">
            {BASES.map(([kind, basis]) => (
              <div key={kind} className="flex items-center gap-4 border-t border-divider py-3.5 first:border-t-0 max-sm:flex-wrap">
                <span className="w-[124px] flex-none text-[14px] font-medium">{t(`consent.kinds.${kind}.name`)}</span>
                <span className="min-w-0 flex-1 text-[13px] text-slate-strong">{t(`consent.kinds.${kind}.examples`)}</span>
                <span className="inline-flex h-6 flex-none items-center rounded-tag bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong">{t(`consent.bases.${basis}`)}</span>
              </div>
            ))}
          </div>
        </SettingsBlock>
      </SettingsCard>

      <CpCard
        title={t('consent.hours')}
        sub={t('consent.hoursHelp')}
        action={
          <DropdownMenu
            align="end"
            trigger={<button type="button" disabled={free.length === 0} className="inline-flex h-8 items-center gap-2 rounded-nav border-0 bg-transparent px-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><PlusIcon size={16} aria-hidden />{t('consent.addCountry')}</button>}
            items={free.map((c) => ({ label: countryParts(c, locale).name, onSelect: () => { setWin(c, {}); setEditing(c); } }))}
          />
        }
      >
        <div className="mt-2 flex flex-col gap-1 overflow-x-auto">
          <div className="grid min-w-[520px] grid-cols-[172px_minmax(0,1fr)_104px] items-center gap-3 text-[12px] text-slate tabular-nums">
            <span />
            <span className="relative block h-4" aria-hidden>
              {AXIS.map((h) => <span key={h} className={`absolute top-0 ${h === 0 ? '' : h === 24 ? '-translate-x-full' : '-translate-x-1/2'}`} style={{ left: `${(h / 24) * 100}%` }}>{String(h).padStart(2, '0')}:00</span>)}
            </span>
            <span />
          </div>
          {zones.map((c) => {
            const w = win(c);
            const { code, name } = countryParts(c, locale);
            const zone = draft.quietHours[c]?.timeZone ?? COUNTRY_ZONE[c] ?? draft.defaultTimezone;
            const open = editing === c;
            return (
              <div key={c} className="flex min-w-[520px] flex-col gap-2">
                <div className="grid grid-cols-[172px_minmax(0,1fr)_104px] items-center gap-3 py-1.5">
                  <span className="flex min-w-0 items-baseline gap-1.5 text-[14px]">
                    <span aria-hidden className="text-[10px] font-bold uppercase text-slate-strong">{code}</span>
                    <span className="truncate font-medium">{name}</span>
                    <span className="text-[12px] text-slate">{zoneLabel(zone, locale)}</span>
                  </span>
                  <WindowBar start={w.start} end={w.end} />
                  <button type="button" aria-expanded={open} aria-label={t('consent.editHours', { country: name })} onClick={() => setEditing(open ? null : c)} className="rounded-nav px-1 text-left text-[14px] tabular-nums text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">{w.start}–{w.end}</button>
                </div>
                {open ? (
                  <div className="flex items-end gap-3 pb-2 pl-1">
                    <Labelled label={t('consent.opens')}>{(id) => <YouInput id={id} type="time" value={w.start} onChange={(e) => setWin(c, { start: e.target.value })} className="!w-32" />}</Labelled>
                    <Labelled label={t('consent.closes')}>{(id) => <YouInput id={id} type="time" value={w.end} onChange={(e) => setWin(c, { end: e.target.value })} className="!w-32" />}</Labelled>
                    {c !== draft.defaultCountry ? <button type="button" onClick={() => remove(c)} className={relChip}>{t('consent.removeCountry')}</button> : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </CpCard>
      <SaveBar dirty={dirty} saving={save.isPending} summary={summary} onSave={() => save.mutate(draft)} onDiscard={() => { setDraft(saved); setEditing(null); }} />
    </SettingsPage>
  );
}
