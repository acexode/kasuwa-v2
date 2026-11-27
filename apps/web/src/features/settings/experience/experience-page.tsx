'use client';

import { Moon, Sun } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { Avatar, Card, cn, Field, SegmentedControl, Select, Separator, Tag, WallboardIcon, type IconComponent } from '@kasuwa/ui';
import { LOCALES, LOCALE_NAMES, type Locale } from '@/i18n/config';
import { formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/format';
import { useFormat, usePreferences, type Prefs } from '@/lib/preferences';
import { useTheme, type ThemeChoice } from '@/lib/theme';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';

const THEMES: { id: ThemeChoice; icon: IconComponent }[] = [{ id: 'light', icon: Sun }, { id: 'dark', icon: Moon }, { id: 'system', icon: WallboardIcon }];

/** Every IANA zone the runtime knows, with the common Nigerian default first. */
export function timeZoneOptions(): string[] {
  const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return ['Africa/Lagos', ...all.filter((z) => z !== 'Africa/Lagos')];
}

const NUMBER_SAMPLE = 1234567.891;

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-4">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {hint && <p className="text-sm text-fg-muted">{hint}</p>}
      </div>
      {children}
    </Card>
  );
}

/** Appearance, language and regional formats. Changes save at once, per user, and apply app-wide. */
export function ExperiencePage() {
  const t = useTranslations('experience');
  const locale = useLocale() as Locale;
  const prefs = usePreferences();
  const { theme, setTheme } = useTheme();
  const fmt = useFormat();
  const zones = useMemo(timeZoneOptions, []);
  const now = new Date();

  const save = (patch: Parameters<typeof prefs.save>[0]) => void prefs.save(patch).then(() => notify.success(t('saved')));
  const sel = <K extends keyof Prefs>(key: K) => (v: string) => save({ [key]: v } as Partial<Prefs>);
  const sampleOpts = { locale, timeZone: prefs.timeZone, dateFormat: prefs.dateFormat, timeFormat: prefs.timeFormat, numberFormat: prefs.numberFormat };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>

      <Section title={t('appearance.title')} hint={t('appearance.hint')}>
        <div role="radiogroup" aria-label={t('appearance.theme')} className="grid grid-cols-3 gap-2">
          {THEMES.map(({ id, icon: I }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={theme === id}
              onClick={() => { setTheme(id); save({ theme: id }); }}
              className={cn('flex flex-col items-center gap-1.5 rounded-lg border border-border p-3 text-base hover:bg-surface-active', theme === id && 'border-primary bg-primary-subtle font-medium text-primary-fg')}
            >
              <I size={18} aria-hidden />
              {t(`appearance.themes.${id}`)}
            </button>
          ))}
        </div>
        <Field label={t('appearance.density')} hint={t('appearance.densityHint')}>
          {() => (
            <SegmentedControl
              aria-label={t('appearance.density')}
              value={prefs.density}
              onValueChange={sel('density')}
              options={(['compact', 'default', 'comfortable'] as const).map((v) => ({ value: v, label: t(`appearance.densities.${v}`) }))}
            />
          )}
        </Field>
        {/* The data-density scope makes the row use the chosen option's tokens before the page-level switch lands. */}
        <div data-density={prefs.density} data-testid="density-preview" aria-label={t('appearance.densityPreview')} role="group" className="overflow-hidden rounded-control bg-surface shadow-[var(--k-shadow-card)]">
          <div className="flex items-center gap-3 px-[var(--k-cell-px)] text-base" style={{ height: 'var(--k-row-h)' }}>
            <span className="inline-flex shrink-0 [&>span]:!size-[var(--k-avatar)]"><Avatar name={t('appearance.previewName')} size="sm" /></span>
            <span className="flex-1 truncate font-medium">{t('appearance.previewName')}</span>
            <Tag color="green" className="!h-[var(--k-chip-h)]">{t('appearance.previewStatus')}</Tag>
          </div>
        </div>
      </Section>

      <Section title={t('language.title')}>
        <Field label={t('language.language')}>
          {(id) => <Select id={id} value={locale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} onValueChange={(l) => void prefs.setLocale(l as Locale)} />}
        </Field>
        <Field label={t('language.timeZone')} hint={t('language.timeZoneHint', { zone: fmt.timeZone })}>
          {(id) => (
            <Select
              id={id}
              value={prefs.timeZoneSetting}
              onValueChange={sel('timeZoneSetting')}
              options={[{ value: 'auto', label: t('language.device') }, ...zones.map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))]}
            />
          )}
        </Field>
      </Section>

      <Section title={t('formats.title')} hint={t('formats.hint')}>
        <Field label={t('formats.firstDay')}>
          {(id) => (
            <Select id={id} value={prefs.firstDay} onValueChange={sel('firstDay')}
              options={[{ value: 'auto', label: t('formats.auto') }, { value: '1', label: t('formats.monday') }, { value: '0', label: t('formats.sunday') }, { value: '6', label: t('formats.saturday') }]} />
          )}
        </Field>
        <Field label={t('formats.date')}>
          {(id) => (
            <Select id={id} value={prefs.dateFormat} onValueChange={sel('dateFormat')}
              options={(['auto', 'dmy', 'mdy', 'ymd'] as const).map((v) => ({
                value: v,
                label: v === 'auto' ? t('formats.auto') : `${t(`formats.dateOrders.${v}`)} (${formatDate(now, { ...sampleOpts, dateFormat: v, style: 'short' })})`,
              }))} />
          )}
        </Field>
        <Field label={t('formats.time')}>
          {(id) => (
            <Select id={id} value={prefs.timeFormat} onValueChange={sel('timeFormat')}
              options={[{ value: 'auto', label: t('formats.auto') }, { value: '12h', label: t('formats.h12') }, { value: '24h', label: t('formats.h24') }]} />
          )}
        </Field>
        <Field label={t('formats.number')}>
          {(id) => (
            <Select id={id} value={prefs.numberFormat} onValueChange={sel('numberFormat')}
              options={(['auto', 'comma-dot', 'dot-comma', 'space-comma', 'apostrophe-dot'] as const).map((v) => ({
                value: v,
                label: v === 'auto' ? t('formats.auto') : formatNumber(NUMBER_SAMPLE, { ...sampleOpts, numberFormat: v, maximumFractionDigits: 2 }),
              }))} />
          )}
        </Field>
        <Separator />
        <div className="flex flex-col gap-1 text-base" aria-label={t('formats.preview')}>
          <span className="text-sm font-medium text-fg-muted">{t('formats.preview')}</span>
          <span data-testid="preview-date">{formatDateTime(now, sampleOpts)}</span>
          <span data-testid="preview-number">{formatNumber(NUMBER_SAMPLE, { ...sampleOpts, maximumFractionDigits: 2 })}</span>
          <span data-testid="preview-money">{formatMoney({ amountMinor: '125000000', currencyCode: prefs.currency }, sampleOpts)}</span>
        </div>
      </Section>
    </div>
  );
}
