'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar, Button, Field, Input, NumberInput, Select, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { SaveBar, SettingsPage, SettingsSection, TypeToConfirmDialog } from '../chrome';
import { useAction, useData } from '../security/use-s1';
import { DomainCard } from '../workspace/workspace-page';

type Workspace = { name: string; slug: string; logoUrl: string | null; defaultLocale: string; defaultCurrency: string; defaultTimeZone: string; trashRetentionDays: number; embedAllowlist: string[]; languages?: { code: string; name: string }[] };

export const LOCALES = ['en', 'fr', 'pcm', 'ha', 'yo', 'ig'];
export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES', 'ZAR', 'XOF', 'XAF', 'UGX', 'TZS', 'RWF', 'EGP', 'MAD'];

export function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['Africa/Lagos', 'Africa/Accra', 'Africa/Nairobi', 'Africa/Johannesburg', 'UTC'];
  }
}

/** One language per line: a code, then its name ("pcm Nigerian Pidgin"). Null when a line is not in that form; empty text is an empty list. */
const langText = (l: { code: string; name: string }[] | undefined) => (l ?? []).map((x) => `${x.code} ${x.name}`).join('\n');
const parseLangs = (text: string): { code: string; name: string }[] | null => {
  const out: { code: string; name: string }[] = [];
  for (const line of text.split('\n').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z]{2,3}(?:-[A-Z]{2})?)\s+(.{1,60})$/.exec(line);
    if (!m || out.some((o) => o.code === m[1])) return null;
    out.push({ code: m[1]!, name: m[2]!.trim() });
  }
  return out;
};

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** Workspace name, logo, address, regional defaults and the owner-only danger zone. */
export function GeneralPage() {
  const t = useTranslations('wsettings');
  const q = useData<Workspace>('/workspace');
  const owner = useData<{ isOwner: boolean }>('/workspace/owner');
  const [saved, setSaved] = useState<Workspace | null>(null);
  const [w, setW] = useState<Workspace | null>(null);
  const [embed, setEmbed] = useState('');
  const [langs, setLangs] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  useEffect(() => {
    if (q.data) { setSaved(q.data); setW(q.data); setEmbed(q.data.embedAllowlist.join('\n')); setLangs(langText(q.data.languages)); }
  }, [q.data]);
  const zones = useMemo(() => timeZones().map((z) => ({ value: z, label: z })), []);

  const embedList = embed.split(/[\s,]+/).filter(Boolean);
  const langList = parseLangs(langs);
  const langsBad = langList === null || (langList.length === 0 && !!saved?.languages?.length);
  const langsDirty = langText(langList ?? []) !== langText(saved?.languages);
  const dirty = !!w && !!saved && (JSON.stringify({ ...w, embedAllowlist: [], languages: [] }) !== JSON.stringify({ ...saved, embedAllowlist: [], languages: [] }) || langsDirty || embedList.join('|') !== saved.embedAllowlist.join('|'));
  const slugBad = !!w && !SLUG.test(w.slug);

  const save = useAction(() => w ? api.patch('/workspace', {
    name: w.name, slug: w.slug, logoUrl: w.logoUrl || null, defaultLocale: w.defaultLocale, defaultCurrency: w.defaultCurrency,
    defaultTimeZone: w.defaultTimeZone, trashRetentionDays: w.trashRetentionDays, embedAllowlist: embedList, ...(langList?.length ? { languages: langList } : {}),
  }) : Promise.resolve(), () => notify.success(t('saved')));
  const del = useAction(async () => { if (w) await api.post('/workspace/delete', { confirm: w.slug }); }, () => { window.location.assign('/'); });

  if (!w || !saved) return <SettingsPage title={t('general.title')}><div /></SettingsPage>;
  const set = (k: keyof Workspace) => (e: { target: { value: string } }) => setW({ ...w, [k]: e.target.value });

  return (
    <SettingsPage title={t('general.title')} description={t('general.description')}>
      <SettingsSection title={t('general.brand')} description={t('general.brandHelp')}>
        <div className="flex items-center gap-3">
          <Avatar name={w.name || '?'} src={w.logoUrl} size="lg" />
          <Field label={t('general.logo')} className="flex-1">{(id) => <Input id={id} value={w.logoUrl ?? ''} onChange={set('logoUrl')} placeholder="https://" />}</Field>
        </div>
        <Field label={t('general.name')}>{(id) => <Input id={id} value={w.name} onChange={set('name')} />}</Field>
        <Field label={t('general.address')} hint={slugBad ? t('general.addressBad') : t('general.addressHint')} error={slugBad ? t('general.addressBad') : undefined}>
          {(id) => <Input id={id} value={w.slug} onChange={(e) => setW({ ...w, slug: e.target.value.toLowerCase() })} />}
        </Field>
      </SettingsSection>

      <SettingsSection title={t('general.regional')} description={t('general.regionalHelp')}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('general.locale')}>{(id) => <Select id={id} value={w.defaultLocale} options={LOCALES.map((l) => ({ value: l, label: l }))} onValueChange={(v) => setW({ ...w, defaultLocale: v })} />}</Field>
          <Field label={t('general.currency')}>{(id) => <Select id={id} value={w.defaultCurrency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onValueChange={(v) => setW({ ...w, defaultCurrency: v })} />}</Field>
          <Field label={t('general.timeZone')}>{(id) => <Select id={id} value={w.defaultTimeZone} options={zones} onValueChange={(v) => setW({ ...w, defaultTimeZone: v })} />}</Field>
        </div>
      </SettingsSection>

      <SettingsSection title={t('general.languages')} description={t('general.languagesHelp')}>
        <Field label={t('general.languagesList')} hint={t('general.languagesHint')} error={langsBad ? t('general.languagesBad') : undefined}>{(id) => <Textarea id={id} rows={4} value={langs} onChange={(e) => setLangs(e.target.value)} />}</Field>
      </SettingsSection>

      <SettingsSection title={t('general.data')} description={t('general.dataHelp')}>
        <Field label={t('general.trash')} hint={t('general.trashHint')}>{() => <NumberInput value={w.trashRetentionDays} onValueChange={(n) => setW({ ...w, trashRetentionDays: n ?? 30 })} />}</Field>
        <Field label={t('general.embed')} hint={t('general.embedHint')}>{(id) => <Textarea id={id} rows={3} value={embed} onChange={(e) => setEmbed(e.target.value)} />}</Field>
      </SettingsSection>

      <DomainCard />

      <SettingsSection title={t('general.danger')} description={t('general.dangerHelp')} danger>
        {owner.data?.isOwner ? (
          <div><Button variant="danger" onClick={() => setConfirmOpen(true)}>{t('general.delete')}</Button></div>
        ) : (
          <p className="text-sm text-fg-muted">{t('general.ownerOnly')}</p>
        )}
      </SettingsSection>

      <TypeToConfirmDialog open={confirmOpen} onOpenChange={setConfirmOpen} title={t('general.deleteTitle')} description={t('general.deleteBody')}
        phrase={saved.slug} confirmLabel={t('general.deleteConfirm')} busy={del.isPending} onConfirm={() => del.mutate()} />

      <SaveBar dirty={dirty && !slugBad && !langsBad} saving={save.isPending} onSave={() => save.mutate()} onDiscard={() => { setW(saved); setEmbed(saved.embedAllowlist.join('\n')); setLangs(langText(saved.languages)); }} />
    </SettingsPage>
  );
}
