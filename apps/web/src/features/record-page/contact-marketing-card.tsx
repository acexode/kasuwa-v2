'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Field, Input, Sheet, Skeleton } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { Pill } from '@/features/relay/relay-ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useContactMarketing, useRecomputeScore, useTrackedLink, type PersonTouch } from './use-contact-marketing';

const SHOWN = 3;
const linkBtn = 'w-fit border-0 bg-transparent p-0 text-[13px] font-medium text-jade-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50 disabled:no-underline';

function TrackedLinkSheet({ personId, open, onOpenChange }: { personId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('w24cMarketing.trackedLink');
  const [url, setUrl] = useState('');
  const link = useTrackedLink(personId);
  const valid = /^https?:\/\/[^\s]+\.[^\s]+$/.test(url.trim());
  const copy = () => {
    const text = link.data?.url;
    if (!text) return;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => notify.success(t('copied')), (e) => notify.error(e));
    else notify.error(new Error(t('copyFailed')));
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} subtitle={t('subtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('close')}</Button><Button variant="primary" disabled={!valid || link.isPending} onClick={() => link.mutate(url.trim())}>{t('create')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('url')} hint={t('urlHint')} error={url && !valid ? t('invalid') : undefined}>{(id) => <Input id={id} value={url} placeholder="https://www.example.com/pricing" onChange={(e) => { setUrl(e.target.value); link.reset(); }} />}</Field>
        {link.data && (
          <Field label={t('result')}>{(id) => (
            <div className="flex items-center gap-2">
              <Input id={id} readOnly value={link.data.url} />
              <Button variant="secondary" onClick={copy}>{t('copy')}</Button>
            </div>
          )}</Field>
        )}
        <p className="m-0 text-[12px] leading-normal text-slate">{t('note')}</p>
      </div>
    </Sheet>
  );
}

/** Marketing facts on the contact page: lead score with Recompute, the touches that brought them in, and a personal tracked link. */
export function ContactMarketingCard({ personId }: { personId: string }) {
  const t = useTranslations('w24cMarketing.contactCard');
  const f = useFormat();
  const access = useAccess();
  const q = useContactMarketing(personId);
  const recompute = useRecomputeScore(personId);
  const [all, setAll] = useState(false);
  const [linking, setLinking] = useState(false);
  if (q.isPending) return <Skeleton className="h-24" />;
  if (q.isError) return <p role="alert" className="m-0 text-[13px] text-status-critical-text">{t('error')}</p>;
  const rule = q.data.score.rule;
  const touches = [...q.data.touches].reverse();
  const shown = all ? touches : touches.slice(0, SHOWN);
  const canManage = access.has('MARKETING_MANAGE');
  const canLink = access.has('MARKETING_SEND');
  const label = (x: PersonTouch) => x.campaign ?? (x.source ? `(${x.source})` : t('direct'));
  const via = (x: PersonTouch) => (t.has(`channel.${x.channel}`) ? t(`channel.${x.channel}`) : x.channel);
  return (
    <section aria-label={t('title')} className="flex flex-col gap-3" data-testid="contact-marketing">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[14px] font-semibold">{t('title')}</h3>
        <button type="button" className={linkBtn} disabled={!canLink} title={canLink ? undefined : t('noAccess')} onClick={() => setLinking(true)}>{t('trackedLink')}</button>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2 text-[13px]">
          <span className="text-slate-strong">{t('score')}</span>
          {rule ? <><b className="text-[16px] font-semibold tabular-nums">{rule.score}</b>{rule.grade && <Pill tone="jade">{t('grade', { grade: rule.grade })}</Pill>}</> : <span className="text-slate">{t('noScore')}</span>}
          <span className="flex-1" />
          <button type="button" className={linkBtn} disabled={!canManage || recompute.isPending} title={canManage ? undefined : t('noAccess')} onClick={() => recompute.mutate()}>{t('recompute')}</button>
        </div>
        {rule && rule.breakdown.map((b) => (
          <div key={b.rule} className="flex gap-2 text-[12px] text-slate"><span className="w-8 flex-none tabular-nums">{b.points > 0 ? `+${b.points}` : b.points}</span><span className="min-w-0 flex-1 truncate">{b.rule}</span></div>
        ))}
        {rule && <span className="text-[12px] text-slate">{t('computed', { when: f.relative(rule.computedAt) })}</span>}
      </div>
      <div className="flex flex-col gap-1 border-t border-divider pt-3">
        <span className="text-[13px] font-medium">{t('touches', { count: touches.length })}</span>
        {touches.length === 0 && <p className="m-0 text-[13px] text-slate">{t('noTouches')}</p>}
        {shown.map((x) => (
          <div key={x.id} className="flex min-h-9 flex-col justify-center text-[13px]">
            <span className="truncate font-medium">{label(x)}</span>
            <span className="truncate text-[12px] text-slate">{[via(x), f.date(x.touchedAt, 'medium')].join(' · ')}</span>
          </div>
        ))}
        {touches.length > SHOWN && <button type="button" className={linkBtn} onClick={() => setAll((v) => !v)}>{all ? t('less') : t('more', { count: touches.length })}</button>}
      </div>
      {linking && <TrackedLinkSheet personId={personId} open onOpenChange={(o) => !o && setLinking(false)} />}
    </section>
  );
}
