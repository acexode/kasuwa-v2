'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { cn, Select } from '@kasuwa/ui';
import { LOCALES, LOCALE_NAMES, type Locale } from '@/i18n/config';
import { formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/format';
import { useFormat, usePreferences, type Density, type Prefs } from '@/lib/preferences';
import { useTheme, type ThemeChoice } from '@/lib/theme';
import { notify } from '@/shell/notify';
import { SaveBar, SettingsBlock, SettingsPage } from '../chrome';

/** Every IANA zone the runtime knows, with the common Nigerian default first. */
export function timeZoneOptions(): string[] {
  const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return ['Africa/Lagos', ...all.filter((z) => z !== 'Africa/Lagos')];
}

const NUMBER_SAMPLE = 1234567.891;
const THEMES: ThemeChoice[] = ['light', 'dark', 'system'];
const DENSITIES: Density[] = ['comfortable', 'default', 'compact'];

type Draft = { theme: ThemeChoice; density: Density; locale: Locale; dateFormat: Prefs['dateFormat']; timeFormat: Prefs['timeFormat']; numberFormat: Prefs['numberFormat']; timeZoneSetting: string; firstDay: Prefs['firstDay'] };

const label = 'text-[13px] font-semibold';
const selectCls = '!min-h-[38px] !rounded-menu !bg-surface !px-3 !text-sm';

function Swatch({ id }: { id: ThemeChoice }) {
  return (
    <span className="flex h-[54px] overflow-hidden rounded-chip shadow-[inset_0_0_0_1px_var(--k-divider)]" aria-hidden>
      <span className="w-[26%] bg-rail" />
      {id !== 'dark' && <span className="flex-1 bg-field" />}
      {id !== 'light' && <span className="flex-1 bg-rail-card" />}
    </span>
  );
}

function Radio({ on }: { on: boolean }) {
  return <span aria-hidden className={cn('size-3.5 shrink-0 rounded-full', on ? 'shadow-[inset_0_0_0_4px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1.5px_var(--k-text-disabled)]')} />;
}

/** The draft theme and density applied to a small sample, so the choice can be judged before saving. */
function Preview({ draft, sample }: { draft: Draft; sample: ReactNode }) {
  const t = useTranslations('experience');
  const f = useFormat();
  const deals: [string, string, string][] = [[t('preview.deal1'), '1845480000', '11 Dec'], [t('preview.deal2'), '1290000000', '14 Dec']];
  return (
    <aside aria-label={t('preview.title')} className="flex w-[340px] shrink-0 flex-col gap-3 pt-[38px] max-xl:hidden">
      <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('preview.title')}</span>
      <div data-theme={draft.theme === 'system' ? undefined : draft.theme} data-density={draft.density} className="flex flex-col gap-2 rounded-card bg-field p-2 text-fg shadow-[inset_0_0_0_1px_var(--k-ring)]">
        <div className="overflow-hidden rounded-menu bg-surface shadow-[inset_0_0_0_1px_var(--k-ring)]">
          <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-divider px-3 py-1.5 text-[11px] tracking-[0.04em] text-slate"><span>{t('preview.deal')}</span><span>{t('preview.value')}</span><span>{t('preview.close')}</span></div>
          {deals.map(([name, minor, date]) => (
            <div key={name} className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-divider px-3 text-[13px] last:border-b-0" style={{ height: 'var(--k-row-h)' }}>
              <span className="truncate font-medium">{name}</span>
              <span className="font-semibold tabular-nums">{formatMoney({ amountMinor: minor, currencyCode: f.currency }, { locale: f.locale, timeZone: f.timeZone })}</span>
              <span className="text-slate">{date}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-0.5 rounded-menu bg-surface px-3 py-2 shadow-[inset_0_0_0_1px_var(--k-ring)]">
          <span className="text-[11px] tracking-[0.04em] text-slate">{t('preview.dtm')}</span>
          <span className="text-sm font-medium">{sample}</span>
        </div>
      </div>
    </aside>
  );
}

/** Appearance, language and regional formats. Changes are drafted, previewed on the right and saved together, per user. */
export function ExperiencePage() {
  const t = useTranslations('experience');
  const locale = useLocale() as Locale;
  const prefs = usePreferences();
  const { theme, setTheme } = useTheme();
  const fmt = useFormat();
  const zones = useMemo(timeZoneOptions, []);
  const now = new Date();
  const saved: Draft = { theme, density: prefs.density, locale, dateFormat: prefs.dateFormat, timeFormat: prefs.timeFormat, numberFormat: prefs.numberFormat, timeZoneSetting: prefs.timeZoneSetting, firstDay: prefs.firstDay };
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [busy, setBusy] = useState(false);
  const d: Draft = { ...saved, ...edits };
  const changed = (Object.keys(edits) as (keyof Draft)[]).filter((k) => edits[k] !== saved[k]);
  const set = <K extends keyof Draft>(k: K) => (v: Draft[K]) => setEdits((e) => ({ ...e, [k]: v }));
  const sampleOpts = { locale: d.locale, timeZone: prefs.timeZone, dateFormat: d.dateFormat, timeFormat: d.timeFormat, numberFormat: d.numberFormat };

  const save = async () => {
    setBusy(true);
    try {
      const { theme: th, locale: loc, ...rest } = Object.fromEntries(changed.map((k) => [k, edits[k]])) as Partial<Draft>;
      await prefs.save({ ...rest, ...(th ? { theme: th } : {}) } as Parameters<typeof prefs.save>[0]);
      if (th) setTheme(th);
      if (loc) await prefs.setLocale(loc);
      setEdits({});
      notify.success(t('saved'));
    } catch (e) {
      notify.error(e);
    } finally {
      setBusy(false);
    }
  };

  const numberExample = formatNumber(NUMBER_SAMPLE, { ...sampleOpts, maximumFractionDigits: 2 });
  return (
    <SettingsPage title={t('title')} description={t('subtitle')} wide>
      <div className="-mt-4 flex gap-8">
        <div className="min-w-0 max-w-[720px] flex-1">
          <SettingsBlock title={t('appearance.title')} description={t('appearance.hint')}>
            <span className={label}>{t('appearance.theme')}</span>
            <div role="radiogroup" aria-label={t('appearance.theme')} className="grid grid-cols-3 gap-2.5">
              {THEMES.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={d.theme === id}
                  aria-label={t(`appearance.themes.${id}`)}
                  onClick={() => set('theme')(id)}
                  className={cn('flex flex-col gap-2 rounded-nav bg-surface p-2 text-left', d.theme === id ? 'shadow-[inset_0_0_0_1.5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}
                >
                  <Swatch id={id} />
                  <span className={cn('flex items-center gap-2 text-[13.5px]', d.theme === id ? 'font-semibold' : 'font-medium')}><Radio on={d.theme === id} />{t(`appearance.themes.${id}`)}</span>
                </button>
              ))}
            </div>
            <span className={label}>{t('appearance.density')}</span>
            <div role="radiogroup" aria-label={t('appearance.density')} className="inline-flex w-fit gap-0.5 rounded-seg bg-seg-track p-0.5">
              {DENSITIES.map((v) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={d.density === v}
                  onClick={() => set('density')(v)}
                  className={cn('rounded-[7px] px-3 py-1.5 text-[13.5px]', d.density === v ? 'bg-surface font-semibold shadow-sm' : 'text-slate-strong')}
                >
                  {t(`appearance.densities.${v}`)}
                </button>
              ))}
            </div>
            <span className="text-[12.5px] leading-normal text-slate">{t('appearance.densityHint')}</span>
          </SettingsBlock>

          <SettingsBlock title={t('language.title')} description={t('language.hint')} last>
            <div className="flex flex-col gap-1.5">
              <label className={label} htmlFor="exp-language">{t('language.language')}</label>
              <Select id="exp-language" className={selectCls} value={d.locale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} onValueChange={(l) => set('locale')(l as Locale)} />
              <span className="text-[12.5px] leading-normal text-slate">{t('language.also')}</span>
            </div>
            <div className="grid grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1.5">
                <label className={label} htmlFor="exp-date">{t('formats.date')}</label>
                <Select
                  id="exp-date"
                  className={selectCls}
                  value={d.dateFormat}
                  onValueChange={(v) => set('dateFormat')(v as Prefs['dateFormat'])}
                  options={(['auto', 'dmy', 'mdy', 'ymd'] as const).map((v) => ({ value: v, label: v === 'auto' ? t('formats.auto') : `${t(`formats.dateOrders.${v}`)} (${formatDate(now, { ...sampleOpts, dateFormat: v, style: 'short' })})` }))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={label} htmlFor="exp-time">{t('formats.time')}</label>
                <Select
                  id="exp-time"
                  className={selectCls}
                  value={d.timeFormat}
                  onValueChange={(v) => set('timeFormat')(v as Prefs['timeFormat'])}
                  options={[{ value: 'auto', label: t('formats.auto') }, { value: '12h', label: t('formats.h12') }, { value: '24h', label: t('formats.h24') }]}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className={label} htmlFor="exp-number">{t('formats.number')}</label>
              <Select
                id="exp-number"
                className={selectCls}
                value={d.numberFormat}
                onValueChange={(v) => set('numberFormat')(v as Prefs['numberFormat'])}
                options={(['auto', 'comma-dot', 'dot-comma', 'space-comma', 'apostrophe-dot'] as const).map((v) => ({
                  value: v,
                  label: v === 'auto' ? t('formats.auto') : `${formatNumber(NUMBER_SAMPLE, { ...sampleOpts, numberFormat: v, maximumFractionDigits: 2 })} · ${t(`formats.numberNotes.${v}`)}`,
                }))}
              />
              <span className="text-[12.5px] leading-normal text-slate">{t('formats.numberHint')}</span>
            </div>
            <div className="grid grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1.5">
                <label className={label} htmlFor="exp-zone">{t('language.timeZone')}</label>
                <Select
                  id="exp-zone"
                  className={selectCls}
                  value={d.timeZoneSetting}
                  onValueChange={set('timeZoneSetting')}
                  options={[{ value: 'auto', label: t('language.device') }, ...zones.map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))]}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={label} htmlFor="exp-first">{t('formats.firstDay')}</label>
                <Select
                  id="exp-first"
                  className={selectCls}
                  value={d.firstDay}
                  onValueChange={(v) => set('firstDay')(v as Prefs['firstDay'])}
                  options={[{ value: 'auto', label: t('formats.auto') }, { value: '1', label: t('formats.monday') }, { value: '0', label: t('formats.sunday') }, { value: '6', label: t('formats.saturday') }]}
                />
              </div>
            </div>
          </SettingsBlock>
        </div>
        <Preview
          draft={d}
          sample={
            <>
              <span data-testid="preview-date">{formatDateTime(now, sampleOpts)}</span>
              <span className="sr-only" data-testid="preview-number">{numberExample}</span>
              {' · '}
              <span data-testid="preview-money">{formatMoney({ amountMinor: '125000000', currencyCode: prefs.currency }, sampleOpts)}</span>
            </>
          }
        />
      </div>
      <p className="m-0 text-[12.5px] text-slate">{t('preview.before', { zone: fmt.timeZone })}</p>
      <SaveBar dirty={changed.length > 0} saving={busy} onSave={() => void save()} onDiscard={() => setEdits({})} summary={changed.map((k) => t(`fields.${k}`)).join(', ')} />
    </SettingsPage>
  );
}
