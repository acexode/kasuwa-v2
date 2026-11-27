'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, Field, Input } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { SaveBar, SettingsPage, SettingsSection } from '../chrome';
import { useAction, useData } from '../security/use-s1';

type Legal = { privacyPolicyUrl: string | null; termsUrl: string | null; dpaContactEmail: string | null; dataProcessingRegion: string | null; dpaAcceptedAt: string | null; dpaAcceptedBy: string | null };
const EDITABLE = ['privacyPolicyUrl', 'termsUrl', 'dpaContactEmail', 'dataProcessingRegion'] as const;

/** Privacy and legal: published policy links, the data processing agreement, and a way into data subject requests. */
export function LegalPage() {
  const t = useTranslations('wsettings');
  const { tenant } = useParams<{ tenant: string }>();
  const q = useData<Legal>('/workspace/legal');
  const [saved, setSaved] = useState<Legal | null>(null);
  const [d, setD] = useState<Legal | null>(null);
  useEffect(() => { if (q.data) { setSaved(q.data); setD(q.data); } }, [q.data]);
  const save = useAction(() => d ? api.put('/workspace/legal', Object.fromEntries(EDITABLE.map((k) => [k, d[k] || null]))) : Promise.resolve(), () => notify.success(t('saved')));
  const accept = useAction(() => api.post('/workspace/legal/accept-dpa'));
  if (!d || !saved) return <SettingsPage title={t('legal.title')}><div /></SettingsPage>;
  const dirty = EDITABLE.some((k) => (d[k] ?? '') !== (saved[k] ?? ''));
  const set = (k: (typeof EDITABLE)[number]) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  return (
    <SettingsPage title={t('legal.title')} description={t('legal.description')}>
      <SettingsSection title={t('legal.policies')} description={t('legal.policiesHelp')}>
        <Field label={t('legal.privacyUrl')}>{(id) => <Input id={id} type="url" value={d.privacyPolicyUrl ?? ''} onChange={set('privacyPolicyUrl')} placeholder="https://" />}</Field>
        <Field label={t('legal.termsUrl')}>{(id) => <Input id={id} type="url" value={d.termsUrl ?? ''} onChange={set('termsUrl')} placeholder="https://" />}</Field>
        <Field label={t('legal.region')} hint={t('legal.regionHint')}>{(id) => <Input id={id} value={d.dataProcessingRegion ?? ''} onChange={set('dataProcessingRegion')} />}</Field>
      </SettingsSection>
      <SettingsSection title={t('legal.dpa')} description={t('legal.dpaHelp')}>
        <Field label={t('legal.dpaEmail')}>{(id) => <Input id={id} type="email" value={d.dpaContactEmail ?? ''} onChange={set('dpaContactEmail')} />}</Field>
        {d.dpaAcceptedAt ? (
          <Banner tone="success">{t('legal.accepted', { date: new Date(d.dpaAcceptedAt).toLocaleDateString(), who: d.dpaAcceptedBy ?? '' })}</Banner>
        ) : (
          <div><Button variant="primary" loading={accept.isPending} onClick={() => accept.mutate()}>{t('legal.accept')}</Button></div>
        )}
      </SettingsSection>
      <SettingsSection title={t('legal.dsar')} description={t('legal.dsarHelp')}>
        <div><Link href={`/${tenant}/settings/privacy`} className="text-accent underline">{t('legal.openDsar')}</Link></div>
      </SettingsSection>
      <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate()} onDiscard={() => setD(saved)} />
    </SettingsPage>
  );
}
