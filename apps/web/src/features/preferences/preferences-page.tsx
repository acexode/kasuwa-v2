'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Card, Field, Input, Select, Separator } from '@kasuwa/ui';
import { LOCALES, LOCALE_NAMES, type Locale } from '@/i18n/config';
import { useFormat, usePreferences } from '@/lib/preferences';
import { useTheme, type ThemeChoice } from '@/lib/theme';
import { BreadcrumbSlot } from '@/shell/page-chrome';

/** Per-user preferences. Settings streams (S1/S4) add sibling pages under /settings. */
export function PreferencesPage() {
  const t = useTranslations('preferences');
  const locale = useLocale() as Locale;
  const { timeZone, weekStartsOn, setPrefs, setLocale } = usePreferences();
  const { theme, setTheme } = useTheme();
  const fmt = useFormat();
  const now = new Date();
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-col gap-4">
        <Field label={t('language')}>
          {(id) => <Select id={id} value={locale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} onValueChange={(l) => void setLocale(l as Locale)} />}
        </Field>
        <Field label={t('theme')}>
          {(id) => (
            <Select id={id} value={theme} onValueChange={(v) => setTheme(v as ThemeChoice)}
              options={(['light', 'dark', 'system'] as const).map((v) => ({ value: v, label: t(`themes.${v}`) }))} />
          )}
        </Field>
        <Field label={t('timeZone')}>
          {(id) => <Input id={id} value={timeZone} onChange={(e) => setPrefs({ timeZone: e.target.value })} />}
        </Field>
        <Field label={t('weekStart')}>
          {(id) => (
            <Select id={id} value={String(weekStartsOn)} onValueChange={(v) => setPrefs({ weekStartsOn: Number(v) })}
              options={[{ value: '1', label: t('monday') }, { value: '0', label: t('sunday') }, { value: '6', label: t('saturday') }]} />
          )}
        </Field>
        <Separator />
        <p className="text-base text-fg-muted">
          {t('preview')}: {fmt.money({ amountMinor: '125000000', currencyCode: 'NGN' })} · {fmt.dateTime(now)} · {fmt.relative(new Date(now.getTime() - 3 * 3600_000))}
        </p>
      </Card>
    </div>
  );
}
