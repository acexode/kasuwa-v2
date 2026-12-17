'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CheckIcon, CopyIcon, EmailIcon, RetryIcon, Skeleton, WarningIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { isDomainName } from '@/lib/validate';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { useAction, useList } from '@/features/email/hooks';
import { SettingsPage } from '@/features/settings/chrome';
import { BodyRow, HeadRow, Meter, Surface } from '@/features/relay/relay-ui';
import { btnGhost32, btnSecondary32, CardHead, EmailTabs, MoreMenu, NoteBar, timeAgo } from '@/features/channels/ch-ui';
import { fieldCls } from '@/features/settings/you-ui';
import { useSendingHealth } from '@/features/channels/ch-data';

type Rec = { type: string; host: string; value: string; priority?: number; purpose: string; verified?: boolean };
export type Domain = { id: string; domain: string; status: 'pending' | 'verified' | 'failed'; records: Rec[]; last_checked_at?: string | null };
type Topic = { id: string };

/** The tab strip of the two email pages. Counts come from the same queries the tabs show. */
export function EmailPageTabs({ active }: { active: 'domains' | 'topics' | 'suppression' | 'settings' }) {
  const t = useTranslations('chan.email');
  const { tenant } = useParams<{ tenant: string }>();
  const domains = useList<Domain>('/sending-domains');
  const topics = useList<Topic>('/campaigns/topics');
  const supp = useList<{ email: string }>('/campaigns/suppressions');
  return (
    <EmailTabs tenant={tenant} active={active} label={t('tabsLabel')} tabs={[
      { key: 'domains', label: t('tab.domains'), count: domains.data?.length, href: 'sending-domains' },
      { key: 'topics', label: t('tab.topics'), count: topics.data?.length, href: 'sending-domains/topics' },
      { key: 'suppression', label: t('tab.suppression'), count: supp.data?.length, href: 'sending-domains/topics#suppression' },
      { key: 'settings', label: t('tab.settings'), href: 'sending-domains/settings' },
    ]} />
  );
}

const PURPOSE = ['dkim', 'spf', 'mail_from', 'dmarc', 'verification'];
const recordOf = (r: Rec) => `${r.type}${r.priority !== undefined ? ` ${r.priority}` : ''}  ${r.host}  ${r.value}`;

function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useTranslations('chan.email');
  return (
    <button type="button" aria-label={label} title={label} onClick={() => { void navigator.clipboard?.writeText(value); notify.success(t('copied')); }}
      className="flex size-8 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
      <CopyIcon size={18} />
    </button>
  );
}

const COLS = '200px 72px 280px minmax(0,1fr) 112px';

function DomainCard({ d }: { d: Domain }) {
  const t = useTranslations('chan.email');
  const locale = useLocale();
  const confirm = useConfirm();
  const verify = useAction((id: string) => api.post(`/sending-domains/${id}/verify`));
  const remove = useAction((id: string) => api.delete(`/sending-domains/${id}`));
  const found = d.records.filter((r) => r.verified).length;
  const required = d.records.filter((r) => r.purpose !== 'dmarc').length;
  const body = [t('mailBody', { domain: d.domain }), '', ...d.records.map(recordOf)].join('\n');
  return (
    <Surface className="flex flex-col">
      <div className="flex flex-wrap items-center gap-3 px-6 py-5">
        <span className="flex min-w-0 flex-[1_1_280px] flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2.5 text-lg font-semibold">
            {d.domain}
            {d.status === 'verified'
              ? <span className="inline-flex h-6 items-center rounded-full bg-jade-tint px-2 text-[12px] font-semibold text-jade-deep">{t('verified')}</span>
              : <span className="inline-flex h-6 items-center rounded-full bg-champagne-tint px-2 text-[12px] font-semibold text-champagne-text">{d.status === 'failed' ? t('failed') : t('recordsFound', { found, total: d.records.length })}</span>}
          </span>
          <span className="text-[13px] text-slate">{t('checkEvery', { when: d.last_checked_at ? timeAgo(d.last_checked_at, locale) : t('never') })}</span>
        </span>
        {d.status !== 'verified' && (
          <a className={`${btnGhost32} no-underline`} href={`mailto:?subject=${encodeURIComponent(t('mailSubject', { domain: d.domain }))}&body=${encodeURIComponent(body)}`}><EmailIcon size={16} />{t('emailIt')}</a>
        )}
        <button type="button" className={btnSecondary32} disabled={verify.isPending} onClick={() => verify.mutate(d.id)}><RetryIcon size={16} />{t('checkNow')}</button>
        <MoreMenu label={t('domainActions')} items={[{ label: t('remove'), danger: true, onSelect: async () => { if (await confirm({ title: t('removeTitle', { domain: d.domain }), description: t('removeBody'), danger: true })) remove.mutate(d.id); } }]} />
      </div>
      {d.records.length > 0 && (
        <div role="table" aria-label={t('records')} className="border-t border-ring">
          <HeadRow cols={COLS}><span>{t('col.record')}</span><span>{t('col.type')}</span><span>{t('col.host')}</span><span>{t('col.value')}</span><span>{t('col.status')}</span></HeadRow>
          {[...d.records].sort((a, b) => PURPOSE.indexOf(a.purpose) - PURPOSE.indexOf(b.purpose)).map((r) => (
            <BodyRow key={`${r.type}${r.host}${r.value}`} cols={COLS} min={56} className="last:border-b-0 max-lg:min-w-[920px]">
              <span className="flex flex-col"><span className="text-[14px] font-medium">{t(`purpose.${r.purpose}`)}</span><span className="text-[12px] text-slate">{t(`purposeHint.${r.purpose}`, { domain: d.domain })}</span></span>
              <span className="text-[13px] text-slate-strong">{r.type}{r.priority !== undefined ? ` ${r.priority}` : ''}</span>
              <span className="flex min-w-0 items-center gap-1"><span className="min-w-0 flex-1 truncate rounded-[6px] bg-surface-sunken px-2 py-1 font-mono text-[12px] text-slate-strong" title={r.host}>{r.host}</span><CopyButton value={r.host} label={t('copyHost')} /></span>
              <span className="flex min-w-0 items-center gap-1"><span className="min-w-0 flex-1 truncate rounded-[6px] bg-surface-sunken px-2 py-1 font-mono text-[12px] text-slate-strong" title={r.value}>{r.value}</span><CopyButton value={r.value} label={t('copyValue')} /></span>
              {r.verified
                ? <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-jade-deep"><span aria-hidden className="size-2 rounded-full bg-jade" />{t('found')}</span>
                : <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-champagne-text"><span aria-hidden className="size-2 rounded-full bg-champagne" />{t('notFound')}</span>}
            </BodyRow>
          ))}
        </div>
      )}
      {d.records.length > 0 && <span className="sr-only">{t('requiredCount', { count: required })}</span>}
    </Surface>
  );
}

function HealthRow({ label, value, of, tone, pct }: { label: string; value: string; of: string; tone: string; pct: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-2"><span className="flex-1 text-[14px] font-medium">{label}</span><span className="text-[14px] font-semibold tabular-nums">{value}</span></div>
      <Meter pct={pct} tone={tone} />
      <span className="text-[12px] text-slate">{of}</span>
    </div>
  );
}

export function SendingHealthCard() {
  const t = useTranslations('chan.email');
  const q = useSendingHealth();
  const h = q.data;
  const pct = (n: number | null) => (n === null ? '—' : `${n}%`);
  return (
    <Surface className="flex flex-col gap-4 p-5">
      <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('health.title')}</span>
      {!h || h.sent === 0 ? <p className="m-0 text-[13px] text-slate">{t('health.none')}</p> : (
        <>
          <HealthRow label={t('health.delivered')} value={pct(h.deliveredPct)} of={t('health.ofAll')} tone="bg-jade" pct={h.deliveredPct ?? 0} />
          <HealthRow label={t('health.bounced')} value={pct(h.bouncedPct)} of={t('health.ofLimit', { limit: `${h.bounceLimitPct}%` })} tone={(h.bouncedPct ?? 0) >= h.bounceLimitPct ? 'bg-status-critical' : (h.bouncedPct ?? 0) > h.bounceLimitPct / 2 ? 'bg-champagne' : 'bg-jade'} pct={((h.bouncedPct ?? 0) / h.bounceLimitPct) * 100} />
          <HealthRow label={t('health.spam')} value={pct(h.complainedPct)} of={t('health.ofLimit', { limit: `${h.complaintLimitPct}%` })} tone={(h.complainedPct ?? 0) >= h.complaintLimitPct ? 'bg-status-critical' : (h.complainedPct ?? 0) > h.complaintLimitPct / 2 ? 'bg-champagne' : 'bg-jade'} pct={((h.complainedPct ?? 0) / h.complaintLimitPct) * 100} />
        </>
      )}
      <span className="flex gap-2 text-[12px] leading-normal text-slate"><CheckIcon size={14} className="mt-px flex-none" />{t('health.note', { bounce: '5%', spam: '0.3%' })}</span>
    </Surface>
  );
}

/** Email and sending domains: the DNS records each domain needs, whether the provider found them, and a way to add another domain. */
export function SendingDomainsPage() {
  const t = useTranslations('chan.email');
  const domains = useList<Domain>('/sending-domains');
  const [domain, setDomain] = useState('');
  const create = useAction(() => api.post('/sending-domains', { domain }), { success: t('added'), onDone: () => setDomain('') });
  const list = domains.data ?? [];
  const domainOk = isDomainName(domain);
  const domainDup = list.some((d) => d.domain.toLowerCase() === domain.trim().toLowerCase());
  const pending = list.find((d) => d.status !== 'verified');
  return (
    <SettingsPage wide title={t('title')} description={t('description')} tabs={<EmailPageTabs active="domains" />}>
      {pending && (
        <NoteBar icon={<WarningIcon size={16} />}>{t('pendingNote', { domain: pending.domain, count: pending.records.filter((r) => r.purpose !== 'dmarc').length || pending.records.length })}</NoteBar>
      )}
      {domains.isLoading ? <Skeleton className="h-40 w-full" /> : list.map((d) => <DomainCard key={d.id} d={d} />)}
      <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-5 max-lg:grid-cols-1">
        <Surface className="flex flex-col gap-3 p-5">
          <CardHead title={t('addAnother')} hint={t('addHint')} />
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (domainOk) create.mutate(undefined); }}>
            <input aria-label={t('domainLabel')} aria-invalid={!!domain.trim() && !domainOk} className={fieldCls} placeholder="mail.example.com" maxLength={253} value={domain} onChange={(e) => setDomain(e.target.value)} />
            <button type="submit" className={`${btnSecondary32} !h-10`} disabled={!domainOk || domainDup || create.isPending}>{t('addDomain')}</button>
          </form>
          {domain.trim() && !domainOk ? <span role="alert" className="text-[12px] text-status-critical-text">{t('badDomain')}</span> : domainDup ? <span role="alert" className="text-[12px] text-status-critical-text">{t('dupDomain')}</span> : null}
        </Surface>
        <SendingHealthCard />
      </div>
    </SettingsPage>
  );
}
