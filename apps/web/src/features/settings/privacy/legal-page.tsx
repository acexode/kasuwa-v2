'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, CheckIcon, Skeleton, WarningIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ConsentSummary } from '@/features/compliance/consent-page';
import { useData as useComplianceData } from '@/features/compliance/hooks';
import type { Sub } from '@/features/compliance/registers-page';
import { Pill } from '@/features/relay/relay-ui';
import { notify } from '@/shell/notify';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { useAction, useData } from '../security/use-s1';
import { AsideCard, Labelled, LabelledSelect, YouInput } from '../you-ui';

const isWebUrl = (v: string): boolean => { try { const u = new URL(v.trim()); return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.'); } catch { return false; } };
const isEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export type Legal = {
  privacyPolicyUrl: string | null; termsUrl: string | null; dpaContactEmail: string | null; dataProcessingRegion: string | null; dpaAcceptedAt: string | null; dpaAcceptedBy: string | null;
  dpoName: string | null; ndpcCategory: 'MAJOR' | 'ORDINARY' | null; ndpcRegistrationNumber: string | null;
};
const EDITABLE = ['privacyPolicyUrl', 'termsUrl', 'dpaContactEmail', 'dataProcessingRegion', 'dpoName', 'ndpcCategory', 'ndpcRegistrationNumber'] as const;
type Key = (typeof EDITABLE)[number];

/** One line of the checklist: `ok` is a tick, otherwise a warning. Pure so the rules can be tested. */
export type CheckItem = { key: string; ok: boolean; text: string };
type Tr = (key: string, values?: Record<string, string | number>) => string;
export function checklist(l: Legal, subs: Sub[] | undefined, sum: ConsentSummary | undefined, t: Tr): CheckItem[] {
  const items: CheckItem[] = [
    { key: 'dpa', ok: !!l.dpaAcceptedAt, text: t(l.dpaAcceptedAt ? 'legal.dpaOk' : 'legal.dpaNo') },
    { key: 'dpo', ok: !!l.dpoName, text: t(l.dpoName ? 'legal.dpoOk' : 'legal.dpoNo') },
    { key: 'policy', ok: !!l.privacyPolicyUrl, text: t(l.privacyPolicyUrl ? 'legal.policyOk' : 'legal.policyNo') },
  ];
  if (sum) items.push({ key: 'ncc', ok: !!sum.dnd.lastNccAt, text: t(sum.dnd.lastNccAt ? 'legal.nccOk' : 'legal.nccNo') });
  for (const s of subs ?? []) if (!s.dpaSigned) items.push({ key: `sub-${s.id}`, ok: false, text: t('legal.subUnsigned', { name: s.name }) });
  if (sum && sum.noConsentRecord > 0) items.push({ key: 'consent', ok: false, text: t('legal.noConsent', { count: sum.noConsentRecord }) });
  return items;
}

/** Legal and DPA: published policies, the data protection officer, the agreement with Kasuwa, and where data is stored. */
export function LegalPage() {
  const t = useTranslations('settingsCompliance');
  const locale = useLocale();
  const q = useData<Legal>('/workspace/legal');
  const subs = useComplianceData<Sub[]>('/compliance/registers/sub-processors').data;
  const sum = useComplianceData<ConsentSummary>('/consent/summary').data;
  const [saved, setSaved] = useState<Legal | null>(null);
  const [d, setD] = useState<Legal | null>(null);
  useEffect(() => { if (q.data) { setSaved(q.data); setD(q.data); } }, [q.data]);
  const save = useAction(() => d ? api.put('/workspace/legal', Object.fromEntries(EDITABLE.map((k) => [k, d[k] || null]))) : Promise.resolve(), () => notify.success(t('saved')));
  const accept = useAction(() => api.post('/workspace/legal/accept-dpa'));

  const dirtyKeys: Key[] = d && saved ? EDITABLE.filter((k) => (d[k] ?? '') !== (saved[k] ?? '')) : [];
  const urlBad = (v: string | null | undefined) => !!v && v.trim() !== '' && !isWebUrl(v);
  const emailBad = !!d?.dpaContactEmail && d.dpaContactEmail.trim() !== '' && !isEmail(d.dpaContactEmail);
  const invalid = !!d && (urlBad(d.privacyPolicyUrl) || urlBad(d.termsUrl) || emailBad);
  const items = d ? checklist(d, subs, sum, t as unknown as Tr) : [];
  const aside = (
    <AsideCard title={t('legal.checklist')}>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {items.map((i) => (
          <li key={i.key} className="flex items-start gap-2.5 text-[14px] leading-snug">
            <span aria-hidden className={`mt-0.5 flex-none ${i.ok ? 'text-jade-text' : 'text-champagne-text'}`}>{i.ok ? <CheckIcon size={14} /> : <WarningIcon size={16} />}</span>
            <span>{i.text}</span>
          </li>
        ))}
      </ul>
    </AsideCard>
  );
  if (!d || !saved) return <SettingsPage title={t('legal.title')} description={t('legal.description')} aside={aside}><Skeleton className="h-40" /></SettingsPage>;
  const set = (k: Key) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const date = d.dpaAcceptedAt ? new Date(d.dpaAcceptedAt).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const categories = [{ value: 'MAJOR', label: t('legal.categories.MAJOR') }, { value: 'ORDINARY', label: t('legal.categories.ORDINARY') }];

  return (
    <SettingsPage title={t('legal.title')} description={t('legal.description')} aside={aside}>
      <SettingsCard>
        <SettingsBlock title={t('legal.policies')} description={t('legal.policiesHelp')}>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Labelled label={t('legal.privacyUrl')} error={urlBad(d.privacyPolicyUrl) ? t('legal.urlInvalid') : undefined}>{(id) => <YouInput id={id} type="url" value={d.privacyPolicyUrl ?? ''} onChange={set('privacyPolicyUrl')} placeholder="https://" />}</Labelled>
            <Labelled label={t('legal.termsUrl')} error={urlBad(d.termsUrl) ? t('legal.urlInvalid') : undefined}>{(id) => <YouInput id={id} type="url" value={d.termsUrl ?? ''} onChange={set('termsUrl')} placeholder="https://" />}</Labelled>
          </div>
          <span className="text-[12px] text-slate">{t('legal.policiesNote')}</span>
        </SettingsBlock>
        <SettingsBlock title={t('legal.dpo')} description={t('legal.dpoHelp')}>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Labelled label={t('legal.dpoName')}>{(id) => <YouInput id={id} value={d.dpoName ?? ''} onChange={set('dpoName')} />}</Labelled>
            <Labelled label={t('legal.dpoEmail')} error={emailBad ? t('legal.emailInvalid') : undefined}>{(id) => <YouInput id={id} type="email" value={d.dpaContactEmail ?? ''} onChange={set('dpaContactEmail')} />}</Labelled>
            <LabelledSelect label={t('legal.category')} value={d.ndpcCategory ?? ''} options={[{ value: '', label: t('legal.categoryNone') }, ...categories]} onValueChange={(v) => setD({ ...d, ndpcCategory: (v || null) as Legal['ndpcCategory'] })} />
            <Labelled label={t('legal.regNumber')}>{(id) => <YouInput id={id} value={d.ndpcRegistrationNumber ?? ''} onChange={set('ndpcRegistrationNumber')} />}</Labelled>
          </div>
        </SettingsBlock>
        <SettingsBlock title={t('legal.agreement')} description={t('legal.agreementHelp')}>
          <div className="flex items-center gap-3 rounded-menu bg-surface px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--k-ring)]">
            {d.dpaAcceptedAt ? <span aria-hidden className="text-jade-text"><CheckIcon size={16} /></span> : <span aria-hidden className="text-champagne-text"><WarningIcon size={16} /></span>}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[14px] font-semibold">{t('legal.dpaName')}</span>
              <span className="text-[12px] text-slate">{d.dpaAcceptedAt ? t('legal.accepted', { date, who: d.dpaAcceptedBy ?? '' }) : t('legal.notAccepted')}</span>
            </span>
            {d.dpaAcceptedAt ? null : <Button variant="primary" loading={accept.isPending} onClick={() => accept.mutate()}>{t('legal.accept')}</Button>}
          </div>
        </SettingsBlock>
        <SettingsBlock title={t('legal.stored')}>
          <div className="flex items-start gap-3">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              {saved.dataProcessingRegion ? <span className="text-[14px] font-semibold">{saved.dataProcessingRegion}</span> : <Labelled label={t('legal.region')} hint={t('legal.regionHint')}>{(id) => <YouInput id={id} value={d.dataProcessingRegion ?? ''} onChange={set('dataProcessingRegion')} />}</Labelled>}
              <span className="text-[12px] leading-normal text-slate">{t('legal.storedNote')}</span>
            </span>
            {saved.dataProcessingRegion ? <Pill tone="neutral">{t('legal.fixed')}</Pill> : null}
          </div>
        </SettingsBlock>
      </SettingsCard>
      <SaveBar dirty={dirtyKeys.length > 0} canSave={!invalid} saving={save.isPending} summary={dirtyKeys.map((k) => t(`legal.fields.${k}`)).slice(0, 2).join(', ')} onSave={() => save.mutate()} onDiscard={() => setD(saved)} />
    </SettingsPage>
  );
}
