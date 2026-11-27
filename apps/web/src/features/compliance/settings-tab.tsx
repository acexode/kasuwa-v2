'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Skeleton, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useData, useDo } from './hooks';

export type ComplianceSettings = {
  optInMode: boolean; defaultCountry: string; defaultTimezone: string; regime: string;
  quietHours: Record<string, { start?: string; end?: string; timeZone?: string }>; dsarDays: Record<string, number>;
};

const COUNTRIES = ['NG', 'GH', 'KE', 'ZA', 'TZ', 'UG', 'RW', 'ET', 'SN', 'CI', 'EG'];
const REGIMES = ['NDPA', 'POPIA', 'KENYA_DPA'];

/** Consent mode (POPIA s.69 opt-in), regime, default country and quiet hours. */
export function SettingsTab() {
  const t = useTranslations('compliance');
  const q = useData<ComplianceSettings>('/consent/settings');
  const [draft, setDraft] = useState<ComplianceSettings | null>(null);
  const [country, setCountry] = useState('NG');
  useEffect(() => { if (q.data) setDraft(q.data); }, [q.data]);
  const save = useDo((s: ComplianceSettings) => api.put('/consent/settings', s), { success: t('saved') });
  if (!draft) return <Skeleton className="h-40" />;
  const win = draft.quietHours[country] ?? {};
  const setWin = (patch: { start?: string; end?: string }) => setDraft({ ...draft, quietHours: { ...draft.quietHours, [country]: { ...win, ...patch } } });
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <Switch checked={draft.optInMode} onCheckedChange={(v) => setDraft({ ...draft, optInMode: v })} label={t('optIn')} />
        <p className="text-sm text-fg-muted">{t('optInHint')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('regime')}>{(id) => <Select id={id} value={draft.regime} onValueChange={(v) => setDraft({ ...draft, regime: v })} options={REGIMES.map((r) => ({ value: r, label: t(`regimes.${r}`) }))} />}</Field>
          <Field label={t('defaultCountry')}>{(id) => <Select id={id} value={draft.defaultCountry} onValueChange={(v) => setDraft({ ...draft, defaultCountry: v })} options={COUNTRIES.map((c) => ({ value: c, label: c }))} />}</Field>
        </div>
      </Card>
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('quietHours')}</h3>
        <Banner tone="info">{t('quietHoursHint')}</Banner>
        <div className="grid items-end gap-3 sm:grid-cols-3">
          <Field label={t('country')}>{(id) => <Select id={id} value={country} onValueChange={setCountry} options={COUNTRIES.map((c) => ({ value: c, label: c }))} />}</Field>
          <Field label={t('opens')}>{(id) => <Input id={id} type="time" value={win.start ?? '08:00'} onChange={(e) => setWin({ start: e.target.value })} />}</Field>
          <Field label={t('closes')}>{(id) => <Input id={id} type="time" value={win.end ?? '20:00'} onChange={(e) => setWin({ end: e.target.value })} />}</Field>
        </div>
      </Card>
      <div><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(draft)}>{t('save')}</Button></div>
    </div>
  );
}
