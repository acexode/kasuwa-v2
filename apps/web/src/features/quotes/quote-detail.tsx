'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import {
  AccountsIcon, CheckIcon, CloseIcon, CopyIcon, ConversationsIcon, DropdownMenu, ESignatureIcon, EmailIcon, LinkIcon, LockIcon, MoreIcon, PaperPlaneIcon, PlusIcon, PreviewIcon, Skeleton, ViewedIcon,
} from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';
import { Crumbs, RelayPage, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { dayTime, DCard, DetailGrid, Fact, FactGroup, FactsCard, FeedItem, ghostIconBtn, HeadCard, linkBtn, monoLinkCls, NameDisc, NoteBlock, recordLinkCls, shortDay, StageStrip, type Stage } from '@/features/relay/detail-ui';
import { useTermsLabel } from '@/features/invoices/payment-terms';
import { dayDate } from './design';
import type { QuoteDetailData } from './types';

type Quote = Row & {
  name: string; quoteNumber: string | null; status: string; version: number; currency: string; expiryDate: string | null; subtotal: Money | null; discountTotal: Money | null; taxTotal: Money | null; total: Money | null;
  terms?: string | null; sentAt?: string | null; createdAt?: string; updatedAt?: string | null; companyId?: string | null; contactId?: string | null;
};
type Line = { id: string; productId: string | null; parentLineId: string | null; description: string | null; quantity: string; unitPrice: Money | null; lineSubtotal: Money | null; lineTax: Money | null; lineTotal: Money | null };
type Product = Row & { sku: string | null; description: string | null };

const GRID = 'grid grid-cols-[minmax(0,1fr)_56px_128px_72px_136px] gap-3';
const HEAD = 'pb-2 border-b border-ring text-[12px] font-medium tracking-[0.06em] text-slate uppercase';
/** "28 Nov 2026, 14:02 WAT": day, month, year, 24-hour time and the zone's short name (Nigerian English says WAT). */
function fullStamp(iso: string, locale: string, timeZone: string): string {
  const at = new Date(iso);
  const p = (loc: string, o: Intl.DateTimeFormatOptions) => userDateTimeFormat(loc, { timeZone, ...o }).formatToParts(at);
  const g = (ps: Intl.DateTimeFormatPart[], type: string) => ps.find((x) => x.type === type)?.value ?? '';
  const day = p(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const time = p(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const zone = g(p(locale.split('-')[0] === 'en' ? 'en-NG' : locale, { timeZoneName: 'short' }), 'timeZoneName');
  return `${g(day, 'day')} ${g(day, 'month')} ${g(day, 'year')}, ${g(time, 'hour')}:${g(time, 'minute')} ${zone}`;
}
const minor = (m: Money | null | undefined) => BigInt(m?.amountMinor ?? '0');

/** Quote record for anything past the draft: header card with stages, facts, lines and totals, and the acceptance, next step and activity beside them. */
export function QuoteDetail({ quoteId }: { quoteId: string }) {
  const t = useTranslations('quoteDoc');
  const f = useFormat();
  const locale = useLocale();
  const termsLabel = useTermsLabel();
  const tenant = getTenant();
  const quote = useCommerceGet<Quote>(`/records/quote/${quoteId}`);
  const detail = useQuery({ queryKey: qk(tenant, 'commerce', 'quotes', 'detail', quoteId), queryFn: async () => (await api.get<{ data: QuoteDetailData }>(`/quotes/${quoteId}/detail`)).data });
  const lines = useCommerceGet<Line[]>(`/quotes/${quoteId}/lines`);
  const products = useRecords<Product>('product', { sort: 'name:asc' });
  const [link, setLink] = useState<string | null>(null);
  const send = useCommerceAction(() => api.post<{ data: { publicPath: string } }>(`/quotes/${quoteId}/send`), { success: t('sentToast'), onDone: (r) => setLink(r.data.publicPath) });
  const share = useCommerceAction(() => api.post<{ data: { publicPath: string } }>(`/quotes/${quoteId}/public-link`), { onDone: (r) => setLink(r.data.publicPath) });
  const revise = useCommerceAction(() => api.post<{ data: { id: string } }>(`/quotes/${quoteId}/revise`), { onDone: (r) => { window.location.assign(`/${tenant}/quotes/${r.data.id}`); } });
  const toOrder = useCommerceAction(() => api.post<{ data: { id: string } }>(`/orders/from-quote/${quoteId}`), { success: t('orderCreated') });
  const q = quote.data;
  const d = detail.data;
  const productById = new Map((products.data ?? []).map((p) => [p.id, p]));

  if (quote.isLoading || !q) return <Skeleton className="m-6 h-64" />;
  const cur = q.currency;
  const m = (v: Money | null | undefined) => f.money(v ?? { amountMinor: '0', currencyCode: cur });
  const money = (minorStr: string) => f.money({ amountMinor: minorStr, currencyCode: cur });
  const when = (iso: string | null | undefined) => (iso ? dayTime(iso, locale, f.timeZone) : '');
  const day = (iso: string | null | undefined) => (iso ? shortDay(iso, locale, f.timeZone) : '');
  const status = q.status;
  const viewed = (d?.views.count ?? 0) > 0;
  const contactName = d?.contact?.name ?? '';
  const expired = status === 'EXPIRED' || (status === 'SENT' && !!q.expiryDate && q.expiryDate < new Date().toISOString().slice(0, 10));
  const days = q.expiryDate ? Math.round((Date.parse(q.expiryDate.slice(0, 10)) - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000) : null;
  const heading = q.quoteNumber ?? t('draft');
  const gross = minor(q.subtotal) + minor(q.discountTotal);
  const net = minor(q.subtotal);
  const vatRate = net > 0n ? Math.round((Number(minor(q.taxTotal)) / Number(net)) * 1000) / 10 : 0;
  const locked = status === 'ACCEPTED';

  const pill: { tone: PillTone; text: ReactNode; className?: string } =
    status === 'ACCEPTED' ? { tone: 'jade', text: <><CheckIcon size={12} strokeWidth={2.2} aria-hidden />{t('status.ACCEPTED')}</> }
      : status === 'REJECTED' ? { tone: 'critical', text: t('status.REJECTED') }
        : expired ? { tone: 'neutral', text: t('status.EXPIRED') }
          : status === 'APPROVED' ? { tone: 'neutral', text: t('status.APPROVED'), className: 'bg-status-available-tint text-status-available-text' }
            : status === 'SENT' && viewed ? { tone: 'champagne', text: t('status.VIEWED') }
              : status === 'IN_REVIEW' ? { tone: 'champagne', text: t('status.IN_REVIEW') }
                : { tone: 'neutral', text: t(`status.${status}`) };

  const approvedSub = d?.approvedAt || d?.approvedByManager || status !== 'DRAFT' ? (d?.maxDiscountPct && d.maxDiscountPct > 0 ? t('stage.discountApproved', { pct: d.maxDiscountPct }) : t('stage.noDiscount')) : t('stage.notYet');
  const reached = { review: status !== 'DRAFT', approved: ['APPROVED', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'].includes(status) && !!(d?.approvedAt || d?.sent || status === 'APPROVED' || status === 'ACCEPTED' || status === 'SENT'), sent: !!d?.sent || ['SENT', 'ACCEPTED', 'REJECTED'].includes(status) };
  const final: Stage =
    status === 'ACCEPTED' ? { key: 'acc', label: t('stage.accepted'), state: 'done', sub: [when(d?.response?.at), contactName ? t('stage.by', { name: contactName }) : ''].filter(Boolean).join(' · ') }
      : status === 'REJECTED' ? { key: 'acc', label: t('stage.declined'), state: 'late', sub: when(d?.response?.at) }
        : expired ? { key: 'acc', label: t('stage.expired'), state: 'late', sub: q.expiryDate ? dayDate(q.expiryDate, locale, { year: false }) : '' }
          : { key: 'acc', label: t('stage.accepted'), state: reached.sent ? 'current' : 'todo', sub: reached.sent ? (days !== null && days >= 0 ? (days === 0 ? t('stage.validToday') : t('stage.validFor', { count: days })) : t('stage.awaiting')) : t('stage.notYet') };
  const stages: Stage[] = [
    { key: 'draft', label: t('stage.draft'), state: status === 'DRAFT' ? 'current' : 'done', sub: t('stage.saved', { date: day(q.updatedAt ?? q.createdAt) }) },
    { key: 'approved', label: t('stage.approved'), state: reached.approved ? 'done' : status === 'IN_REVIEW' ? 'current' : 'todo', sub: status === 'IN_REVIEW' ? t('stage.waiting') : reached.approved ? approvedSub : t('stage.notYet') },
    { key: 'sent', label: t('stage.sent'), state: reached.sent ? 'done' : status === 'APPROVED' ? 'current' : 'todo', sub: d?.sent ? [when(d.sent.at), d.sent.by].filter(Boolean).join(' · ') : t('stage.notSent') },
    { key: 'viewed', label: t('stage.viewed'), state: viewed ? 'done' : status === 'SENT' && !expired ? 'current' : 'todo', sub: viewed ? t('stage.views', { count: d!.views.count, first: when(d!.views.first) }) : t('stage.noViews') },
    final,
  ];

  const feed: { key: string; icon: ReactNode; title: string; sub: string }[] = [];
  const viewEvents = (d?.events ?? []).filter((e) => e.name === 'quote.viewed');
  for (const e of d?.events ?? []) {
    const by = e.actor ? ` · ${e.actor}` : '';
    if (e.name === 'quote.accepted') feed.push({ key: `${e.at}a`, icon: <ESignatureIcon size={14} strokeWidth={2} />, title: contactName ? t('feed.acceptedBy', { name: contactName }) : t('feed.accepted'), sub: when(e.at) });
    else if (e.name === 'quote.rejected') feed.push({ key: `${e.at}r`, icon: <CloseIcon size={14} strokeWidth={2} />, title: t('feed.declined'), sub: when(e.at) });
    else if (e.name === 'quote.expired') feed.push({ key: `${e.at}x`, icon: <CloseIcon size={14} strokeWidth={2} />, title: t('feed.expired'), sub: when(e.at) });
    else if (e.name === 'quote.viewed') {
      const nth = viewEvents.length - viewEvents.indexOf(e);
      feed.push({ key: `${e.at}v`, icon: <ViewedIcon size={14} strokeWidth={2} />, title: nth === 1 ? t('feed.firstViewed') : t('feed.viewedNth', { n: nth }), sub: when(e.at) });
    } else if (e.name === 'quote.sent') feed.push({ key: `${e.at}s`, icon: <PaperPlaneIcon size={14} strokeWidth={2} />, title: t('feed.sent'), sub: `${when(e.at)}${by}` });
    else if (e.name === 'quote.approved') feed.push({ key: `${e.at}p`, icon: <CheckIcon size={14} strokeWidth={2} />, title: t('feed.approved'), sub: `${when(e.at)}${by}` });
    else if (e.name === 'quote.in-review') feed.push({ key: `${e.at}w`, icon: <CheckIcon size={14} strokeWidth={2} />, title: t('feed.inReview'), sub: `${when(e.at)}${by}` });
    else if (e.name === 'order.created') feed.push({ key: `${e.at}o`, icon: <PlusIcon size={14} strokeWidth={2} />, title: t('feed.order'), sub: `${when(e.at)}${by}` });
  }
  feed.push({ key: 'created', icon: <PlusIcon size={14} strokeWidth={2} />, title: t('feed.created'), sub: [when(q.createdAt), d?.preparedBy].filter(Boolean).join(' · ') });

  const copyLink = async (path: string) => {
    try { await navigator.clipboard.writeText(`${window.location.origin}/api/v1${path}`); notify.success(t('linkCopied')); } catch { notify.error(new Error(t('linkFailed'))); }
  };
  const message = (path: string) => t('shareMessage', { name: contactName.split(' ')[0] ?? '', number: heading, total: m(q.total), link: `${window.location.origin}/api/v1${path}` });
  const canShare = !['DRAFT', 'IN_REVIEW'].includes(status);
  const companyLink = q.companyId && d?.company?.name ? (
    <Link href={`/${tenant}/objects/company/${q.companyId}`} className={recordLinkCls}><AccountsIcon size={14} strokeWidth={2} className="text-slate-strong" aria-hidden />{d.company.name}</Link>
  ) : null;
  const openBuilder = `/${tenant}/quotes/${quoteId}?edit=1`;

  const primary =
    status === 'ACCEPTED' ? (d?.invoice ? <Link href={`/${tenant}/invoices/${d.invoice.id}`} className={`${relPrimary} no-underline`}>{t('action.openInvoice')}</Link>
      : d?.order ? <button type="button" className={relPrimary} onClick={() => window.location.assign(`/${tenant}/objects/salesOrder/${d.order!.id}`)}>{t('action.openOrder')}</button>
        : <button type="button" className={relPrimary} disabled={toOrder.isPending} onClick={() => toOrder.mutate(undefined, { onSuccess: () => { void detail.refetch(); } })}>{t('action.createOrder')}</button>)
      : status === 'APPROVED' ? <button type="button" className={relPrimary} disabled={send.isPending} onClick={() => send.mutate(undefined)}><PaperPlaneIcon size={16} strokeWidth={2} aria-hidden />{t('action.send')}</button>
        : status === 'SENT' && !expired ? <button type="button" className={relPrimary} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(t('followUpMessage', { name: contactName.split(' ')[0] ?? '', number: heading, quote: q.name }))}`, '_blank', 'noopener')}><ConversationsIcon size={16} strokeWidth={2} aria-hidden />{t('action.followUp')}</button>
          : status === 'REJECTED' || expired ? <button type="button" className={relPrimary} disabled={revise.isPending} onClick={() => revise.mutate(undefined)}>{t('action.duplicate')}</button> : null;

  const actions = (
    <>
      {primary}
      <button type="button" className={relBtn} onClick={() => window.open(`/api/v1/quotes/${quoteId}/pdf`, '_blank', 'noopener')}><PreviewIcon size={16} strokeWidth={2} aria-hidden />{t('action.pdf')}</button>
      {canShare && <button type="button" className={relBtn} disabled={share.isPending} onClick={() => share.mutate(undefined, { onSuccess: (r) => { void copyLink(r.data.publicPath); } })}><LinkIcon size={16} strokeWidth={2} aria-hidden />{t('action.customerLink')}</button>}
      {status !== 'ACCEPTED' && (status === 'REJECTED' || expired ? null : <button type="button" className={relBtn} disabled={revise.isPending} onClick={() => revise.mutate(undefined)}><CopyIcon size={16} strokeWidth={2} aria-hidden />{t('action.duplicate')}</button>)}
      {status === 'ACCEPTED' && <button type="button" className={relBtn} disabled={revise.isPending} onClick={() => revise.mutate(undefined)}><CopyIcon size={16} strokeWidth={2} aria-hidden />{t('action.duplicate')}</button>}
      <DropdownMenu align="end" trigger={<button type="button" aria-label={t('action.more')} title={t('action.more')} className={ghostIconBtn}><MoreIcon size={18} strokeWidth={1.9} /></button>} items={[{ label: t('action.openBuilder'), onSelect: () => window.location.assign(openBuilder) }]} />
    </>
  );

  const next: { text: string; extra?: string } =
    status === 'ACCEPTED'
      ? d?.invoice ? { text: t('next.invoiced', { number: d.invoice.number ?? '' }), extra: t('next.invoiceTotal', { amount: money(d.invoice.totalMinor) }) }
        : d?.order ? { text: t('next.ordered', { number: d.order.number ?? '' }) } : { text: t('next.accepted') }
      : status === 'APPROVED' ? { text: t('next.approved') }
        : status === 'SENT' && !expired ? { text: viewed ? t('next.viewed') : t('next.sent') }
          : status === 'IN_REVIEW' ? { text: t('next.inReview') }
            : { text: t('next.closed') };

  const lineRows = (lines.data ?? []).filter((l) => !l.parentLineId);
  const includes = (id: string) => (lines.data ?? []).filter((l) => l.parentLineId === id).map((l) => `${Number(l.quantity)} × ${l.description}`).join('; ');

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), { label: t('title'), href: `/${tenant}/quotes` }, heading]} />
      <HeadCard
        eyebrowText={`${t('quote')} · ${q.name}`}
        title={`${heading} · v${q.version}`}
        mono
        pill={pill}
        context={<>{companyLink}{companyLink && ' · '}{contactName && <>{t('forContact', { name: contactName })} · </>}{q.expiryDate && <>{t('validUntilShort', { date: dayDate(q.expiryDate, locale, { year: false }) })} · </>}{cur}</>}
        figureLabel={t('totalWithVat')}
        figure={m(q.total)}
        actions={actions}
      >
        <StageStrip stages={stages} label={t('stages')} />
      </HeadCard>
      {locked && (
        <div className="flex items-center gap-2 rounded-[12px] bg-surface-sunken px-4 py-3 text-[13px] text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">
          <LockIcon size={14} strokeWidth={2} className="text-slate" aria-hidden />{t('lockNote')}
        </div>
      )}
      <DetailGrid
        left={
          <FactsCard title={t('details')}>
            <FactGroup title={t('group.customer')}>
              <Fact label={t('fact.account')}>{companyLink ?? '—'}</Fact>
              <Fact label={t('fact.contact')}>{d?.contact?.name && q.contactId ? <Link href={`/${tenant}/objects/person/${q.contactId}`} className={recordLinkCls}><NameDisc name={d.contact.name} />{d.contact.name}</Link> : '—'}</Fact>
              {d?.poNumber && <Fact label={t('fact.po')}><span className="font-mono">{d.poNumber}</span></Fact>}
              {d?.deal && <Fact label={t('fact.deal')}><Link href={`/${tenant}/objects/opportunity/${d.deal.id}`} className="text-inherit no-underline hover:underline">{d.deal.name}</Link></Fact>}
            </FactGroup>
            <FactGroup title={t('group.pricing')}>
              {d?.priceBook && <Fact label={t('fact.priceBook')}>{d.priceBook}</Fact>}
              {d?.paymentTerms && <Fact label={t('fact.terms')}>{termsLabel(d.paymentTerms.code, d.paymentTerms.days)}</Fact>}
              <Fact label={t('fact.currency')}>{(() => { try { return `${cur} · ${new Intl.DisplayNames(locale, { type: 'currency' }).of(cur) ?? cur}`; } catch { return cur; } })()}</Fact>
            </FactGroup>
            <FactGroup title={t('group.validity')}>
              <Fact label={t('fact.validUntil')}>{q.expiryDate ? `${dayDate(q.expiryDate, locale)}${days !== null && days >= 0 && !locked ? ` · ${t('daysCount', { count: days })}` : ''}` : '—'}</Fact>
              {d?.preparedBy && <Fact label={t('fact.preparedBy')}>{d.preparedBy}</Fact>}
              {d?.invoice && <Fact label={t('fact.invoice')}><Link href={`/${tenant}/invoices/${d.invoice.id}`} className={monoLinkCls}>{d.invoice.number}</Link></Fact>}
            </FactGroup>
          </FactsCard>
        }
        main={
          <>
            {link && (
              <DCard title={t('share.title')} action={<button type="button" aria-label={t('share.close')} onClick={() => setLink(null)} className="flex size-7 items-center justify-center text-slate"><CloseIcon size={13} /></button>}>
                <div className="flex h-[38px] items-center gap-2 rounded-[8px] bg-surface-sunken pr-1.5 pl-3 shadow-[inset_0_0_0_1px_var(--k-divider)]">
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{`${window.location.origin}/api/v1${link}`}</span>
                  <button type="button" className={`${relBtn} !h-7`} onClick={() => void copyLink(link)}>{t('share.copy')}</button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 text-[12.5px] text-slate">{t('share.note')}</span>
                  <button type="button" className={relBtn} onClick={() => { window.location.href = `mailto:${d?.contact?.email ?? ''}?subject=${encodeURIComponent(t('share.subject', { number: heading }))}&body=${encodeURIComponent(message(link))}`; }}><EmailIcon size={16} strokeWidth={2} aria-hidden />{t('share.email')}</button>
                  <button type="button" className={relPrimary} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(message(link))}`, '_blank', 'noopener')}><ConversationsIcon size={16} strokeWidth={2} aria-hidden />{t('share.whatsapp')}</button>
                </div>
              </DCard>
            )}
            <DCard
              title={t('lines')}
              action={<button type="button" className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-transparent px-3 text-md font-medium text-slate-strong hover:bg-surface-sunken" onClick={() => window.open(`/api/v1/quotes/${quoteId}/pdf`, '_blank', 'noopener')}><ViewedIcon size={16} strokeWidth={2} aria-hidden />{t('previewAsCustomer')}</button>}
            >
              <div className="overflow-x-auto">
                <div className="min-w-[560px]">
                  <div className={`${GRID} ${HEAD}`}>
                    <span>{t('col.item')}</span><span className="text-right">{t('col.qty')}</span><span className="text-right">{t('col.unitPrice')}</span><span className="text-right">{t('col.vat')}</span><span className="text-right">{t('col.amount')}</span>
                  </div>
                  {lineRows.map((l) => {
                    const sub = Number(minor(l.lineSubtotal));
                    const rate = sub > 0 ? Math.round((Number(minor(l.lineTax)) / sub) * 1000) / 10 : null;
                    const inc = includes(l.id);
                    const p = l.productId ? productById.get(l.productId) : undefined;
                    return (
                      <div key={l.id} className={`${GRID} items-start border-b border-divider py-3 text-[14px]`}>
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="font-medium">{l.description}</span>
                          {(p?.sku || p?.description) && <span className="text-[12px] text-slate">{p?.sku && <span className="font-mono">{p.sku}</span>}{p?.sku && p?.description ? ' · ' : ''}{p?.description}</span>}
                          {inc && <span className="text-[12px] text-slate">{t('includes', { items: inc })}</span>}
                        </span>
                        <span className="text-right tabular-nums">{Number(l.quantity)}</span>
                        <span className="text-right tabular-nums">{m(l.unitPrice)}</span>
                        <span className="text-right text-slate-strong">{rate === null ? '—' : `${rate}%`}</span>
                        <span className="text-right font-semibold tabular-nums">{m(l.lineSubtotal ?? l.lineTotal)}</span>
                      </div>
                    );
                  })}
                  {!lines.isLoading && !lineRows.length && <p className="m-0 py-4 text-md text-slate-strong">{t('noLines')}</p>}
                </div>
              </div>
              <div className="flex justify-end">
                <div className="w-[360px] max-sm:w-full">
                  {([[t('totals.subtotal'), money(gross.toString())], [t('totals.discount'), m(q.discountTotal)], [t('totals.net'), money(net.toString())], [t('totals.vat', { rate: String(vatRate) }), m(q.taxTotal)]] as string[][]).map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-6 py-1 text-[14px]"><span className="text-slate-strong">{label}</span><span className="tabular-nums">{value}</span></div>
                  ))}
                  <div className="mt-2 flex justify-between gap-6 border-t border-ink pt-3 text-[16px] font-semibold"><span>{t('totals.total', { currency: cur })}</span><span className="tabular-nums">{m(q.total)}</span></div>
                </div>
              </div>
              {q.terms && <NoteBlock label={t('noteToCustomer')}>{q.terms}</NoteBlock>}
            </DCard>
          </>
        }
        right={
          <>
            {d?.response && (
              <DCard title={t('acceptance.title')}>
                <div className={`flex flex-col gap-2 rounded-[10px] p-3 ${status === 'ACCEPTED' ? 'bg-jade-tint' : 'bg-surface-sunken'}`}>
                  <span className={`flex items-center gap-2 text-md font-semibold ${status === 'ACCEPTED' ? 'text-jade-text' : 'text-ink'}`}>
                    {status === 'ACCEPTED' ? <ESignatureIcon size={16} strokeWidth={2} aria-hidden /> : <CloseIcon size={16} strokeWidth={2} aria-hidden />}
                    {status === 'ACCEPTED' ? t('acceptance.acceptedBy', { name: contactName || t('acceptance.customer') }) : t('acceptance.declined')}
                  </span>
                  {(d.contact?.title || d.company?.name) && <span className="text-[13px] text-slate-strong">{[d.contact?.title, d.company?.name].filter(Boolean).join(', ')}</span>}
                  <span className="text-[12px] text-slate tabular-nums">{[fullStamp(d.response.at, locale, f.timeZone), t('acceptance.viaLink'), d.response.note].filter(Boolean).join(' · ')}</span>
                </div>
                {status === 'ACCEPTED' && <button type="button" className={`${linkBtn} self-center`} onClick={() => window.open(`/api/v1/quotes/${quoteId}/pdf`, '_blank', 'noopener')}><PreviewIcon size={16} strokeWidth={2} aria-hidden />{t('acceptance.pdf')}</button>}
              </DCard>
            )}
            <DCard title={t('next.title')} gap={2}>
              <span className="text-md leading-normal text-slate-strong">{next.text}</span>
              {next.extra && <span className="text-[13px] text-slate tabular-nums">{next.extra}</span>}
            </DCard>
            <DCard title={t('activity')} gap={1}>
              {feed.map((e) => <FeedItem key={e.key} icon={e.icon} title={e.title} sub={e.sub} />)}
            </DCard>
          </>
        }
      />
    </RelayPage>
  );
}
