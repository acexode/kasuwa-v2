'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Field, Input, Select, Sheet, Skeleton } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { Pill, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { useFormat } from '@/lib/preferences';
import { useConsentActions, useConsentSubject, type ConsentSubject } from './use-consent-subject';

const CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP', 'VOICE'] as const;
const PURPOSES = ['marketing', 'service', 'transactional'] as const;
const BASES = ['CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST'] as const;
const TONE: Record<string, PillTone> = { GRANTED: 'jade', WITHDRAWN: 'critical', DENIED: 'critical', EXPIRED: 'champagne', PENDING: 'neutral' };

/** Whether the viewer may change consent for this kind of subject; the API stays the real check. */
export function useCanEditConsent(subject: ConsentSubject): boolean {
  const access = useAccess();
  return subject.kind === 'point' ? access.can('consentRecord', 'create') : access.can(subject.kind, 'update');
}

/** Per-channel opt-in and opt-out for one purpose. Each button records a row in the consent ledger with the agent as the source. */
export function ConsentChannelRows({ subject }: { subject: ConsentSubject }) {
  const t = useTranslations('w24cConsent.channels');
  const c = useTranslations('compliance');
  const f = useFormat();
  const q = useConsentSubject(subject);
  const act = useConsentActions(subject);
  const canEdit = useCanEditConsent(subject);
  const [purpose, setPurpose] = useState<string>('marketing');
  if (q.isPending) return <Skeleton className="h-32" />;
  if (q.isError) return <p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p>;
  const standing = (ch: string) => q.data.standing.find((s) => s.purpose === purpose && s.channel === ch);
  const busy = act.grant.isPending || act.withdraw.isPending;
  return (
    <div className="flex flex-col gap-3" data-testid="consent-channels">
      <Field label={t('purpose')}>{(id) => <Select id={id} value={purpose} searchable={false} onValueChange={setPurpose} options={PURPOSES.map((p) => ({ value: p, label: c(`purposes.${p}`) }))} />}</Field>
      {q.data.standing.length === 0 && <p className="m-0 text-[13px] text-slate">{t('none')}</p>}
      <div className="flex flex-col">
        {CHANNELS.map((ch) => {
          const s = standing(ch);
          const granted = s?.status === 'GRANTED';
          return (
            <div key={ch} className="flex min-h-14 items-center gap-3 border-t border-divider first:border-t-0">
              <span className="flex min-w-0 flex-1 flex-col"><span className="text-[14px] font-medium">{t(`channel.${ch}`)}</span><span className="text-[12px] text-slate">{s ? t('since', { date: f.date(s.since, 'medium') }) : t('noRecord')}</span></span>
              <Pill tone={s ? TONE[s.status] ?? 'neutral' : 'neutral'}>{s ? c(`consentStatus.${s.status}`) : t('noRecordShort')}</Pill>
              <button type="button" className={relRowBtn} disabled={!canEdit || busy} title={canEdit ? undefined : t('noAccess')}
                onClick={() => (granted ? act.withdraw : act.grant).mutate({ channel: ch, purpose })}>{granted ? t('optOut') : t('optIn')}</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Lawful basis for holding the data, separate from permission to message. Newest first, with a short form to record another. */
export function ProcessingBasisBlock({ subject }: { subject: Exclude<ConsentSubject, { kind: 'point' }> }) {
  const t = useTranslations('w24cConsent.processing');
  const c = useTranslations('compliance');
  const f = useFormat();
  const q = useConsentSubject(subject);
  const act = useConsentActions(subject);
  const canEdit = useCanEditConsent(subject);
  const [basis, setBasis] = useState<string>('CONSENT');
  const [notice, setNotice] = useState('');
  if (q.isPending) return <Skeleton className="h-24" />;
  if (q.isError) return <p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="consent-processing">
      {q.data.processing.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('none')}</p> : (
        <div className="flex flex-col">
          {q.data.processing.map((b) => (
            <div key={b.id} className="flex min-h-12 items-center gap-3 border-t border-divider first:border-t-0">
              <span className="flex min-w-0 flex-1 flex-col"><span className="text-[14px] font-medium">{c(`lawfulBasis.${b.lawfulBasis}`)}</span><span className="text-[12px] text-slate">{[c.has(`purposes.${b.purpose}`) ? c(`purposes.${b.purpose}`) : b.purpose, b.noticeVersion ? c('noticeVersion', { version: b.noticeVersion }) : null, f.date(b.recordedAt, 'medium')].filter(Boolean).join(' · ')}</span></span>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <Field label={t('basis')}>{(id) => <Select id={id} value={basis} searchable={false} onValueChange={setBasis} options={BASES.map((b) => ({ value: b, label: c(`lawfulBasis.${b}`) }))} />}</Field>
        <Field label={t('notice')} hint={t('noticeHint')}>{(id) => <Input id={id} value={notice} maxLength={100} placeholder="v3" onChange={(e) => setNotice(e.target.value)} />}</Field>
      </div>
      <div><Button variant="secondary" disabled={!canEdit || act.processing.isPending} title={canEdit ? undefined : t('noAccess')} onClick={() => act.processing.mutate({ lawfulBasis: basis, purpose: 'marketing', noticeVersion: notice.trim() || undefined })}>{t('record')}</Button></div>
    </div>
  );
}

/** Opens from the consent card on a contact or lead: change permission to message and record the lawful basis. */
export function ConsentManageSheet({ subject, name, open, onOpenChange }: { subject: Exclude<ConsentSubject, { kind: 'point' }>; name: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('w24cConsent.manage');
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} subtitle={t('subtitle', { name })}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="primary" onClick={() => onOpenChange(false)}>{t('done')}</Button></div>}>
      <div className="flex flex-col gap-6 p-6">
        <section className="flex flex-col gap-3"><h3 className="m-0 text-[14px] font-semibold">{t('permission')}</h3><ConsentChannelRows subject={subject} /></section>
        <section className="flex flex-col gap-3 border-t border-divider pt-5"><h3 className="m-0 text-[14px] font-semibold">{t('basis')}</h3><ProcessingBasisBlock subject={subject} /></section>
        <p className="m-0 text-[12px] leading-normal text-slate">{t('note')}</p>
      </div>
    </Sheet>
  );
}
