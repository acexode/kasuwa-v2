'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState, OpenIcon, PlusIcon, Sheet, Skeleton, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { BodyRow, HeadRow, Initials, Pill, StatCards, Surface, relPrimary, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { btnPrimary32, CardHead, MoreMenu } from '@/features/channels/ch-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { ButtonTabs } from '@/features/settings/integrations/intg-ui';
import { Labelled, LabelledSelect, YouInput } from '@/features/settings/you-ui';
import { DistributeLeadSheet } from './distribute-lead-sheet';
import { useAdminAction, useAdminList } from '../portal/admin-hooks';

type Money = { amountMinor: string; currencyCode: string };
type Conflict = { type: 'opportunity' | 'registration'; name?: string; stage?: string; partnerName?: string; status?: string };
type Deal = { id: string; name: string; customerName: string; partnerId: string; amount: Money | null; status: string; conflicts: Conflict[]; approvalRequestId: string | null };
type Mdf = { id: string; title: string; partnerId: string; status: string; budget: Money | null; approvedAmount: Money | null; claimAmount: Money | null };
type Rule = { id: string; name: string; position?: number; method: string; minTier: string | null; acceptHours: number; isActive: boolean; partnerIds: string[]; maxAttempts?: number; criteria?: unknown };
type Offer = { id: string; partnerId: string | null; status: string; attempt: number; dueAt: string | null; lead: { companyName?: string } };
type Partner = { id: string; name: string; tier?: string | null };
type Tab = 'deals' | 'mdf' | 'leads';

const money = (m: Money | null, locale?: string) => (m ? (Number(m.amountMinor) / 100).toLocaleString(locale, { style: 'currency', currency: m.currencyCode }) : '—');
const DEAL_TONE: Record<string, PillTone> = { SUBMITTED: 'champagne', APPROVED: 'jade', CONVERTED: 'jade', REJECTED: 'neutral', EXPIRED: 'neutral', WITHDRAWN: 'neutral', DRAFT: 'neutral' };
const MDF_TONE: Record<string, PillTone> = { SUBMITTED: 'champagne', CLAIM_SUBMITTED: 'champagne', APPROVED: 'jade', CLAIM_APPROVED: 'jade', PAID: 'jade', REJECTED: 'neutral', CLAIM_REJECTED: 'neutral', DRAFT: 'neutral' };
const DEAL_COLS = 'minmax(0,1.3fr) minmax(0,1.3fr) 130px 110px minmax(0,1fr) 120px';
const MDF_COLS = 'minmax(0,1.3fr) minmax(0,1.4fr) 130px 130px 120px';

function PartnerCell({ partner }: { partner?: Partner }) {
  const ti = useTranslations('intg.partners');
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Initials name={partner?.name ?? '?'} />
      <span className="flex min-w-0 flex-col"><span className="truncate text-[14px] font-semibold">{partner?.name ?? ti('unknownPartner')}</span>{partner?.tier ? <span className="truncate text-[12px] text-slate">{ti('tier', { tier: partner.tier.charAt(0) + partner.tier.slice(1).toLowerCase() })}</span> : null}</span>
    </span>
  );
}

/** Approve with an optional note, or reject with a required reason. */
function DecideSheet({ title, kind, open, onOpenChange, canOverride, onDecide, children }: { title: string; kind: 'deal' | 'mdf'; open: boolean; onOpenChange: (o: boolean) => void; canOverride?: boolean; onDecide: (d: 'approve' | 'reject', reason: string) => void; children?: React.ReactNode }) {
  const t = useTranslations(kind === 'deal' ? 'partners.admin.deals' : 'partners.admin.mdf');
  const ti = useTranslations('intg.partners');
  const [reason, setReason] = useState('');
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={title} closeLabel={ti('close')} className="!max-w-[480px]"
      footer={<>
        <button type="button" className={`${relRowBtn} !text-status-critical-text`} disabled={!reason.trim()} onClick={() => { onDecide('reject', reason); setReason(''); }}>{t('reject')}</button>
        <button type="button" className={relPrimary} onClick={() => { onDecide('approve', reason); setReason(''); }}>{canOverride ? (t as (k: string) => string)('approveOverride') : t('approve')}</button>
      </>}>
      <div className="flex flex-col gap-5 p-6">
        {children}
        <Labelled label={t('reason')}>{(id) => <YouInput id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Labelled>
      </div>
    </Sheet>
  );
}

function Deals({ partners }: { partners: Map<string, Partner> }) {
  const t = useTranslations('partners.admin.deals');
  const ti = useTranslations('intg.partners');
  const locale = useLocale();
  const q = useAdminList<Deal[]>('partners', '/partners/deals');
  const [review, setReview] = useState<Deal | null>(null);
  const decide = useAdminAction('partners', (v: { id: string; decision: 'approve' | 'reject'; reason?: string; override?: boolean }) => api.post(`/partners/deals/${v.id}/decision`, { decision: v.decision, reason: v.reason || undefined, overrideConflicts: v.override }), { onDone: () => setReview(null) });
  const convert = useAdminAction('partners', (id: string) => api.post(`/partners/deals/${id}/convert`), { success: t('converted') });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (!q.data?.length) return <Surface className="p-6"><EmptyState title={t('empty')} /></Surface>;
  return (
    <Surface className="overflow-x-auto">
      <div role="table" aria-label={t('empty')} className="min-w-[860px]">
        <HeadRow cols={DEAL_COLS}><span>{ti('col.partner')}</span><span>{ti('col.deal')}</span><span className="text-right">{ti('col.value')}</span><span>{ti('col.status')}</span><span /><span /></HeadRow>
        {q.data.map((d) => (
          <BodyRow key={d.id} cols={DEAL_COLS} min={64} className="last:border-b-0">
            <PartnerCell partner={partners.get(d.partnerId)} />
            <span className="flex min-w-0 flex-col"><span className="truncate text-[14px] font-medium">{d.customerName}</span><span className={`truncate text-[12px] ${d.conflicts.length ? 'font-semibold text-champagne-text' : 'text-slate'}`}>{d.conflicts.length ? t('conflicts') : d.name}</span></span>
            <span className="text-right font-semibold tabular-nums">{money(d.amount, locale)}</span>
            <Pill tone={DEAL_TONE[d.status] ?? 'neutral'}>{t(`status.${d.status}` as 'status.DRAFT')}</Pill>
            <span className="text-[13px] text-slate">{d.status === 'SUBMITTED' && d.approvalRequestId ? t('inApproval') : ''}</span>
            <span className="flex justify-end">
              {d.status === 'SUBMITTED' && !d.approvalRequestId ? <button type="button" className={relRowBtn} aria-label={`${ti('review')} ${d.customerName}`} onClick={() => setReview(d)}>{ti('review')}</button> : null}
              {d.status === 'APPROVED' ? <button type="button" className={relRowBtn} onClick={() => convert.mutate(d.id)}>{t('convert')}</button> : null}
            </span>
          </BodyRow>
        ))}
      </div>
      {review ? (
        <DecideSheet key={review.id} title={review.customerName} kind="deal" open onOpenChange={(o) => { if (!o) setReview(null); }} canOverride={review.conflicts.length > 0}
          onDecide={(decision, reason) => decide.mutate({ id: review.id, decision, reason, override: review.conflicts.length > 0 })}>
          {review.conflicts.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 rounded-card bg-champagne-tint p-3 text-[13px] text-slate-strong">
              {review.conflicts.map((c, i) => <li key={i}>{c.type === 'opportunity' ? t('conflictOpp', { name: c.name ?? '', stage: c.stage ?? '' }) : t('conflictReg', { partner: c.partnerName ?? '', status: c.status ?? '' })}</li>)}
            </ul>
          )}
        </DecideSheet>
      ) : null}
    </Surface>
  );
}

function MdfAdmin({ partners }: { partners: Map<string, Partner> }) {
  const t = useTranslations('partners.admin.mdf');
  const ti = useTranslations('intg.partners');
  const locale = useLocale();
  const q = useAdminList<Mdf[]>('partners', '/partners/mdf');
  const [review, setReview] = useState<Mdf | null>(null);
  const decide = useAdminAction('partners', (v: { id: string; decision: 'approve' | 'reject'; reason?: string }) => api.post(`/partners/mdf/${v.id}/decision`, { decision: v.decision, reason: v.reason || undefined }), { onDone: () => setReview(null) });
  const paid = useAdminAction('partners', (id: string) => api.post(`/partners/mdf/${id}/paid`));
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (!q.data?.length) return <Surface className="p-6"><EmptyState title={t('empty')} /></Surface>;
  return (
    <Surface className="flex flex-col overflow-x-auto">
      <div className="px-6 py-5"><CardHead title={ti('mdf.title')} hint={ti('mdf.hint')} /></div>
      <div role="table" aria-label={ti('mdf.title')} className="min-w-[760px] overflow-x-auto border-t border-ring">
        {q.data.map((m) => (
          <BodyRow key={m.id} cols={MDF_COLS} min={64} className="last:border-b-0">
            <PartnerCell partner={partners.get(m.partnerId)} />
            <span className="truncate text-[14px] font-medium">{m.title}</span>
            <span className="text-right font-semibold tabular-nums">{money(m.claimAmount ?? m.approvedAmount ?? m.budget, locale)}</span>
            <Pill tone={MDF_TONE[m.status] ?? 'neutral'}>{t(`status.${m.status}` as 'status.DRAFT')}</Pill>
            <span className="flex justify-end">
              {(m.status === 'SUBMITTED' || m.status === 'CLAIM_SUBMITTED') ? <button type="button" className={relRowBtn} aria-label={`${ti('review')} ${m.title}`} onClick={() => setReview(m)}>{ti('review')}</button> : null}
              {m.status === 'CLAIM_APPROVED' ? <button type="button" className={relRowBtn} onClick={() => paid.mutate(m.id)}>{t('markPaid')}</button> : null}
            </span>
          </BodyRow>
        ))}
      </div>
      {review ? <DecideSheet key={review.id} title={review.title} kind="mdf" open onOpenChange={(o) => { if (!o) setReview(null); }} onDecide={(decision, reason) => decide.mutate({ id: review.id, decision, reason })} /> : null}
    </Surface>
  );
}

function RuleSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('partners.admin.leads');
  const ti = useTranslations('intg.partners');
  const [form, setForm] = useState({ name: '', method: 'round_robin', acceptHours: '24', minTier: '' });
  const hoursOk = Number(form.acceptHours) >= 1 && Number(form.acceptHours) <= 720;
  const create = useAdminAction('partners', () => api.post('/partners/lead-rules', { name: form.name.trim(), method: form.method, acceptHours: Number(form.acceptHours), minTier: form.minTier || null, partnerIds: [] }), { success: t('ruleSaved'), onDone: () => { setForm({ ...form, name: '' }); onOpenChange(false); } });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={ti('leads.newRule')} subtitle={ti('leads.hint')} closeLabel={ti('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={relRowBtn} onClick={() => onOpenChange(false)}>{ti('cancel')}</button><button type="button" className={relPrimary} disabled={!form.name.trim() || !hoursOk || create.isPending} onClick={() => create.mutate(undefined)}>{t('addRule')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('ruleName')}>{(id) => <YouInput id={id} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Labelled>
        <LabelledSelect label={t('method')} value={form.method} onValueChange={(v) => setForm({ ...form, method: v })} options={['round_robin', 'tier_weighted', 'first_available'].map((m) => ({ value: m, label: t(`methods.${m}` as 'methods.round_robin') }))} />
        <LabelledSelect label={t('minTier')} value={form.minTier} onValueChange={(v) => setForm({ ...form, minTier: v })} options={[{ value: '', label: t('anyTier') }, ...['SILVER', 'GOLD', 'PLATINUM'].map((x) => ({ value: x, label: x.charAt(0) + x.slice(1).toLowerCase() }))]} />
        <Labelled label={t('acceptHours')} error={hoursOk ? undefined : ti('hoursRange')}>{(id) => <YouInput id={id} inputMode="numeric" value={form.acceptHours} onChange={(e) => setForm({ ...form, acceptHours: e.target.value.replace(/\D/g, '') })} />}</Labelled>
      </div>
    </Sheet>
  );
}

function Distribution({ partners }: { partners: Map<string, Partner> }) {
  const t = useTranslations('partners.admin.leads');
  const ti = useTranslations('intg.partners');
  const rules = useAdminList<Rule[]>('partners', '/partners/lead-rules');
  const offers = useAdminList<Offer[]>('partners', '/partners/leads');
  const [sheet, setSheet] = useState(false);
  const [distributing, setDistributing] = useState(false);
  const askConfirm = useConfirm();
  const td = useTranslations('w24cSales.distribute');
  const remove = useAdminAction('partners', (id: string) => api.delete(`/partners/lead-rules/${id}`));
  const toggle = useAdminAction('partners', (r: Rule) => api.put(`/partners/lead-rules/${r.id}`, { name: r.name, position: r.position, isActive: !r.isActive, criteria: r.criteria ?? null, method: r.method, partnerIds: r.partnerIds, minTier: r.minTier, acceptHours: r.acceptHours, maxAttempts: r.maxAttempts }));
  const list = rules.data ?? [];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_296px] items-start gap-6 max-xl:grid-cols-1">
      <Surface className="flex flex-col">
        <div className="px-6 py-5"><CardHead title={ti('leads.title')} hint={ti('leads.hint')} actions={<button type="button" className="inline-flex h-8 items-center gap-2 border-0 bg-transparent px-3 text-md font-medium text-slate-strong hover:bg-surface-sunken" onClick={() => setSheet(true)}><PlusIcon size={16} />{ti('leads.newRule')}</button>} /></div>
        {rules.isLoading ? <Skeleton className="m-6 h-20" /> : list.length === 0 ? <div className="border-t border-ring p-6"><EmptyState title={ti('leads.empty')} /></div> : (
          <ul className="m-0 list-none border-t border-ring p-0">
            {list.map((r, i) => {
              return (
                <li key={r.id} className="flex items-start gap-3 border-b border-divider px-6 py-4 last:border-b-0">
                  <span aria-hidden className="flex size-6 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold">{i + 1}</span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[14px] font-semibold">{r.name}</span>
                    <span className="text-[13px] leading-normal text-slate">{ti('leads.summary', { method: t(`methods.${r.method}` as 'methods.round_robin'), tier: r.minTier ? r.minTier.charAt(0) + r.minTier.slice(1).toLowerCase() : t('anyTier'), hours: r.acceptHours })}{r.criteria ? ` · ${ti('leads.hasCriteria')}` : ''}</span>
                  </span>
                  <Switch aria-label={ti('leads.active', { name: r.name })} checked={r.isActive} onCheckedChange={() => toggle.mutate(r)} />
                  <MoreMenu label={ti('leads.actions')} items={[{ label: t('delete'), danger: true, onSelect: async () => { if (await askConfirm({ title: ti('leads.deleteTitle', { name: r.name }), description: ti('leads.deleteBody'), danger: true })) remove.mutate(r.id); } }]} />
                </li>
              );
            })}
          </ul>
        )}
      </Surface>
      <Surface className="flex flex-col gap-3 p-5">
        <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{ti('leads.recent')}</span>
        <button type="button" className={relRowBtn} onClick={() => setDistributing(true)}>{td('open')}</button>
        {!offers.data?.length ? <span className="text-[13px] text-slate">{t('noOffers')}</span> : offers.data.slice(0, 6).map((o) => (
          <span key={o.id} className="flex flex-col gap-0.5 text-[13px]">
            <span><b className="font-semibold">{o.lead.companyName ?? t('unnamed')}</b> → {o.partnerId ? (partners.get(o.partnerId)?.name ?? ti('unknownPartner')) : ti('leads.noPartner')}</span>
            <span className={o.status === 'ACCEPTED' ? 'text-jade-deep' : o.status === 'OFFERED' ? 'text-champagne-text' : 'text-slate'}>{t(`status.${o.status}` as 'status.OFFERED')} · {t('attempt', { n: o.attempt })}</span>
          </span>
        ))}
      </Surface>
      <RuleSheet open={sheet} onOpenChange={setSheet} />
      <DistributeLeadSheet open={distributing} onOpenChange={setDistributing} partners={[...partners.values()].map((x) => ({ id: x.id, name: x.name }))} />
    </div>
  );
}

/** Settings → Partner programme: who is waiting on you (deals and funds) and the rules for sharing leads with partners. */
export function PartnersAdminPage() {
  const t = useTranslations('partners.admin');
  const ti = useTranslations('intg.partners');
  const locale = useLocale();
  const { tenant } = useParams<{ tenant: string }>();
  const partners = useAdminList<Partner[]>('lookups', '/records/partner?limit=200');
  const deals = useAdminList<Deal[]>('partners', '/partners/deals');
  const mdf = useAdminList<Mdf[]>('partners', '/partners/mdf');
  const [tab, setTab] = useState<Tab>('deals');
  const map = new Map((partners.data ?? []).map((p) => [p.id, p]));
  const tiers = ['GOLD', 'SILVER', 'BRONZE', 'PLATINUM'].map((x) => [x, (partners.data ?? []).filter((p) => (p.tier ?? '').toUpperCase() === x).length] as const).filter(([, n]) => n > 0);
  const waitingDeals = (deals.data ?? []).filter((d) => d.status === 'SUBMITTED').length;
  const waitingMdf = (mdf.data ?? []).filter((m) => m.status === 'SUBMITTED' || m.status === 'CLAIM_SUBMITTED').length;
  const approved = (deals.data ?? []).filter((d) => d.status === 'APPROVED');
  const cur = new Set(approved.map((d) => d.amount?.currencyCode).filter(Boolean));
  const approvedValue = cur.size === 1 ? money({ amountMinor: String(approved.reduce((s, d) => s + Number(d.amount?.amountMinor ?? 0), 0)), currencyCode: [...cur][0]! }, locale) : String(approved.length);
  const mdfOpen = (mdf.data ?? []).filter((m) => ['APPROVED', 'CLAIM_SUBMITTED', 'CLAIM_APPROVED'].includes(m.status));
  const mdfCur = new Set(mdfOpen.map((m) => (m.approvedAmount ?? m.budget)?.currencyCode).filter(Boolean));
  const mdfValue = mdfCur.size === 1 ? money({ amountMinor: String(mdfOpen.reduce((s, m) => s + Number((m.approvedAmount ?? m.budget)?.amountMinor ?? 0), 0)), currencyCode: [...mdfCur][0]! }, locale) : String(mdfOpen.length);
  return (
    <SettingsPage wide title={t('title')} description={ti('description')}
      actions={<Link href={`/${tenant}/settings/portals`} className={`${btnPrimary32} !h-9 no-underline`}><OpenIcon size={16} />{ti('openPortal')}</Link>}
      tabs={
        <>
          <StatCards items={[
            { key: 'partners', label: ti('stats.partners'), value: partners.data?.length ?? '—', sub: tiers.length ? tiers.map(([k, n]) => `${n} ${k.charAt(0) + k.slice(1).toLowerCase()}`).join(' · ') : ti('stats.noTiers') },
            { key: 'waiting', label: ti('stats.waiting'), value: waitingDeals + waitingMdf, sub: ti('stats.waitingSub', { deals: waitingDeals, funds: waitingMdf }), attention: waitingDeals + waitingMdf > 0 },
            { key: 'approved', label: ti('stats.approved'), value: approvedValue, sub: ti('stats.approvedSub', { count: approved.length }) },
            { key: 'funds', label: ti('stats.funds'), value: mdfValue, sub: ti('stats.fundsSub', { count: mdfOpen.length }) },
          ]} />
          <ButtonTabs value={tab} onChange={setTab} label={ti('tabsLabel')} tabs={[
            { key: 'deals', label: t('tabs.deals'), count: deals.data?.length },
            { key: 'mdf', label: ti('tabs.mdf'), count: mdf.data?.length },
            { key: 'leads', label: t('tabs.leads') },
          ]} />
        </>
      }
    >
      {tab === 'deals' ? <Deals partners={map} /> : tab === 'mdf' ? <MdfAdmin partners={map} /> : <Distribution partners={map} />}
    </SettingsPage>
  );
}
