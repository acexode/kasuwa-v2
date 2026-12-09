'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AccountsIcon, CheckIcon, ChevronDownIcon, ClockIcon, ChevronUpIcon, CloseIcon, ConversationsIcon, CopyIcon, DropdownMenu, EmailIcon, EmptyState, LinkIcon, MoreIcon, PaperPlaneIcon, PlusIcon, PreviewIcon, RecordPaymentIcon, Skeleton, Switch, ViewedIcon,
} from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';
import { dayDate, RING } from '@/features/quotes/design';
import { Crumbs, RelayPage, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { dayTime, shortDay, DCard, DetailGrid, Fact, FactGroup, FactsCard, FeedItem, ghostIconBtn, HeadCard, linkBtn, monoLinkCls, NameDisc, NoteBlock, recordLinkCls, StageStrip, type Stage } from '@/features/relay/detail-ui';
import { PaymentLinkCard } from './payment-link-card';
import { PaymentLinksCard } from './payment-links-card';
import { useAccess } from '@/features/actions/access';
import { methodKind, type InvoiceDetailData } from './types';
import { useSendReminder } from './use-reminder';

type Invoice = Row & {
  invoiceNumber: string | null; kind: string; status: string; currency: string; issueDate: string | null; dueDate: string | null; subtotal: Money | null; taxTotal: Money | null; whtTotal: Money | null;
  total: Money | null; amountPaid: Money | null; balanceDue: Money | null; irn: string | null; eInvoiceStatus: string; qrPayload: string | null; creditedInvoiceId: string | null; taxInclusive?: boolean;
  companyId?: string | null; contactId?: string | null; quoteId?: string | null; salesOrderId?: string | null; notes?: string | null; createdAt?: string;
};
type Line = Row & { description: string | null; quantity: string; unitPrice: Money | null; lineTotal: Money | null; lineSubtotal?: Money | null; lineTax?: Money | null; productId?: string | null };
type Payment = Row & { amount: Money | null; provider: string; reference: string; status: string; paidAt: string | null; method: string | null };
type Product = Row & { sku: string | null; description: string | null };

const GRID = 'grid grid-cols-[minmax(0,1fr)_56px_128px_72px_136px] gap-3';
const HEAD = 'pb-2 border-b border-ring text-[12px] font-medium tracking-[0.06em] text-slate uppercase';
const PAY_GRID = 'grid grid-cols-[minmax(0,1fr)_120px_minmax(0,1.2fr)_128px_96px] gap-3';
const minor = (m: Money | null | undefined) => Number(m?.amountMinor ?? 0);

/** Invoice record: header card with stages, then facts, lines and payments, and the balance, reminders and activity beside them. */
export function InvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations('invoiceDoc');
  const f = useFormat();
  const locale = useLocale();
  const confirm = useConfirm();
  const tenant = getTenant();
  const search = useSearchParams();
  const { state } = useAuth();
  const reminder = useSendReminder();
  const { has } = useAccess();
  const inv = useCommerceGet<Invoice>(`/records/invoice/${invoiceId}`);
  const detail = useQuery({ queryKey: qk(tenant, 'commerce', 'invoices', 'detail', invoiceId), queryFn: async () => (await api.get<{ data: InvoiceDetailData }>(`/invoices/${invoiceId}/detail`)).data });
  const lines = useRecords<Line>('invoiceLine', { filter: { invoiceId: { eq: invoiceId } }, sort: 'position:asc' });
  const products = useRecords<Product>('product', { sort: 'name:asc' });
  const payments = useRecords<Payment>('payment', { filter: { invoiceId: { eq: invoiceId } }, sort: 'createdAt:desc' });
  const unpaid = useRecords<Invoice>('invoice', { filter: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }, sort: 'dueDate:asc' });
  const [panel, setPanel] = useState<null | 'link' | 'record'>(search?.get('record') ? 'record' : null);
  const [amount, setAmount] = useState('');
  const issue = useCommerceAction(() => api.post(`/invoices/${invoiceId}/issue`), { success: t('issued') });
  const voidIt = useCommerceAction(() => api.post(`/invoices/${invoiceId}/void`), { success: t('voided') });
  const credit = useCommerceAction(() => api.post(`/invoices/${invoiceId}/credit-note`, {}), { success: t('creditCreated') });
  const einvoice = useCommerceAction(() => api.post(`/invoices/${invoiceId}/einvoice`), { success: t('einvoiceDone') });
  const toggleAuto = useCommerceAction((enabled: boolean) => api.post(`/invoices/${invoiceId}/auto-reminders`, { enabled }), { success: t('reminders.toggled') });
  const sendNow = useCommerceAction((channels: string[]) => api.post<{ data: { sent: string[]; failed: { channel: string; error: string }[] } }>(`/invoices/${invoiceId}/send`, { channels }), {
    onDone: (r) => { if (r.data.sent.length) notify.success(t('sendToCustomer.sent')); if (r.data.failed.length) notify.error(new Error(r.data.failed.map((x) => `${t(`reminders.channel.${x.channel}`)}: ${x.error}`).join('; '))); },
  });
  const pay = useCommerceAction(() => api.post(`/invoices/${invoiceId}/payments`, { amountMinor: String(Math.round(Number(amount) * 100)), method: 'bank_transfer' }), { success: t('paymentRecorded'), onDone: () => { setAmount(''); setPanel(null); } });
  const i = inv.data;
  const d = detail.data;
  const open = i?.status === 'ISSUED' || i?.status === 'PARTIALLY_PAID';
  const canLink = open && i?.kind === 'INVOICE';

  const queue = useMemo(() => (unpaid.data ?? []).map((r) => r.id), [unpaid.data]);
  const at = queue.indexOf(invoiceId);
  useEffect(() => {
    const go = (to: number) => { const id = queue[to]; if (id) window.location.assign(`/${tenant}/invoices/${id}`); };
    const h = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]')) return;
      if (e.key === 'j') go(at + 1);
      else if (e.key === 'k') go(at - 1);
      else if (e.key === 'p' && canLink) setPanel('link');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [at, queue, tenant, canLink]);

  if (inv.isLoading || !i) return <Skeleton className="m-6 h-64" />;
  const go = (to: number) => { const id = queue[to]; if (id) window.location.assign(`/${tenant}/invoices/${id}`); };
  const m = (v: Money | null | undefined) => f.money(v ?? { amountMinor: '0', currencyCode: i.currency });
  const cur = i.currency;
  const net = minor(i.subtotal);
  const taxRate = net > 0 ? Math.round((minor(i.taxTotal) / net) * 1000) / 10 : 0;
  const pct = minor(i.total) > 0 ? Math.min(100, Math.round((minor(i.amountPaid) / minor(i.total)) * 100)) : 0;
  const today = new Date().toISOString().slice(0, 10);
  const dueDays = i.dueDate ? Math.round((Date.parse(i.dueDate.slice(0, 10)) - Date.parse(today)) / 86_400_000) : null;
  const late = open && dueDays !== null && dueDays < 0 && minor(i.balanceDue) > 0;
  const heading = i.invoiceNumber ?? t('draft');
  const isCredit = i.kind === 'CREDIT_NOTE';
  const contactName = d?.contact?.name ?? '';
  const pays = payments.data ?? [];
  const received = pays.filter((p) => p.status === 'SUCCEEDED');
  const productById = new Map((products.data ?? []).map((p) => [p.id, p]));
  const when = (iso: string | null | undefined) => (iso ? dayTime(iso, locale, f.timeZone) : '');
  const shortOnly = (iso: string | null | undefined) => (iso ? shortDay(iso, locale, f.timeZone) : '');
  const currencyName = (() => { try { return new Intl.DisplayNames(locale, { type: 'currency' }).of(cur) ?? cur; } catch { return cur; } })();
  const providers = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format((d?.payBy ?? []).map((p) => p.charAt(0).toUpperCase() + p.slice(1)));
  const lateDays = late ? -dueDays! : 0;

  const pill: { tone: PillTone; text: string } =
    i.status === 'DRAFT' ? { tone: 'neutral', text: t('status.DRAFT') }
      : i.status === 'VOID' ? { tone: 'neutral', text: t('status.VOID') }
        : i.status === 'PAID' ? { tone: 'jade', text: t('status.PAID') }
          : late ? { tone: 'critical', text: t('pill.overdue', { count: lateDays }) }
            : i.status === 'PARTIALLY_PAID' ? { tone: 'champagne', text: t('status.PARTLY_PAID') }
              : { tone: 'neutral', text: dueDays === 0 ? t('pill.dueToday') : dueDays !== null && dueDays > 0 ? t('pill.dueIn', { count: dueDays }) : t('status.UNPAID') };

  const sentDone = i.status !== 'DRAFT';
  const views = d?.views;
  const channelName = (c: string) => t(`reminders.channel.${c}`);
  const channelInline = (c: string) => (c === 'whatsapp' ? channelName(c) : channelName(c).toLowerCase());
  const sentVia = d?.sentVia?.length ? new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(d.sentVia.map(channelInline)) : '';
  const nextAt = (iso: string) => {
    const d = new Date(iso);
    const wk = userDateTimeFormat(locale, { weekday: 'short', timeZone: f.timeZone }).format(d);
    return `${wk} ${dayTime(d, locale, f.timeZone)}`;
  };
  const stepName = (k: { kind?: string; days?: number }) => t(`reminders.step.${k.kind ?? 'on'}`, { days: k.days ?? 0 });
  const createdSub = [t('stage.created', { date: shortOnly(d?.createdAt ?? i.createdAt) }), d?.owner ? t('stage.by', { name: d.owner }) : ''].filter(Boolean).join(' ');
  const stages: Stage[] = [
    { key: 'draft', label: t('stage.draft'), state: 'done', sub: createdSub },
    { key: 'sent', label: t('stage.sent'), state: sentDone ? 'done' : 'todo', sub: sentDone ? [shortOnly(d?.issuedAt ?? i.issueDate), sentVia || d?.issuedBy].filter(Boolean).join(' · ') : t('stage.notSent') },
    { key: 'viewed', label: t('stage.viewed'), state: views?.count ? 'done' : 'todo', sub: views?.count ? t('stage.opened', { count: views.count, date: shortOnly(views.last) }) : t('stage.noViews') },
    {
      key: 'due', label: t('stage.due'), state: late ? 'late' : i.status === 'PAID' || i.status === 'VOID' ? 'done' : sentDone ? 'current' : 'todo',
      sub: i.dueDate ? `${dayDate(i.dueDate, locale, { year: false })}${late ? ` · ${t('due.late', { count: lateDays })}` : dueDays !== null && dueDays >= 0 && i.status !== 'PAID' ? ` · ${dueDays === 0 ? t('due.today') : t('due.in', { count: dueDays })}` : ''}` : '—',
    },
    { key: 'paid', label: t('stage.paid'), state: i.status === 'PAID' ? 'done' : 'todo', sub: t('stage.paidOf', { paid: m(i.amountPaid), total: m(i.total) }) },
  ];

  const feed: { key: string; icon: ReactNode; title: string; sub: string }[] = [];
  for (const e of d?.events ?? []) {
    const by = e.actor ? ` · ${e.actor}` : '';
    const sub = `${when(e.at)}${by}`;
    if (e.name === 'invoice.viewed') feed.push({ key: `${e.at}w`, icon: <ViewedIcon size={14} strokeWidth={2} />, title: t(contactName ? 'feed.viewedBy' : 'feed.viewed', { name: contactName.split(' ')[0] ?? '' }), sub: `${when(e.at)}${e.properties.via ? ` · ${t('feed.from', { channel: channelInline(String(e.properties.via)) })}` : ''}` });
    else if (e.name === 'invoice.sent') feed.push({ key: `${e.at}s`, icon: <PaperPlaneIcon size={14} strokeWidth={2} />, title: t('feed.sentOn', { channels: new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(((e.properties.channels as string[] | undefined) ?? []).map(channelInline)) }), sub });
    else if (e.name === 'invoice.reminder-sent' && e.properties.auto) feed.push({ key: `${e.at}ra`, icon: e.properties.channel === 'whatsapp' ? <ConversationsIcon size={14} strokeWidth={2} /> : <EmailIcon size={14} strokeWidth={2} />, title: t(e.properties.channel === 'whatsapp' ? 'feed.autoWhatsapp' : 'feed.autoEmail'), sub: when(e.at) });
    else if (e.name === 'invoice.reminder-sent') feed.push({ key: `${e.at}r`, icon: e.properties.channel === 'whatsapp' ? <ConversationsIcon size={14} strokeWidth={2} /> : <EmailIcon size={14} strokeWidth={2} />, title: t(e.properties.channel === 'whatsapp' ? 'feed.reminderWhatsapp' : 'feed.reminderEmail'), sub });
    else if (e.name === 'payment.received') feed.push({ key: `${e.at}p`, icon: <RecordPaymentIcon size={14} strokeWidth={2} />, title: t('feed.payment', { amount: f.money({ amountMinor: String(e.properties.amountMinor ?? '0'), currencyCode: cur }) }), sub });
    else if (e.name === 'invoice.issued') feed.push({ key: `${e.at}i`, icon: <PaperPlaneIcon size={14} strokeWidth={2} />, title: t('feed.issued'), sub });
    else if (e.name === 'invoice.void') feed.push({ key: `${e.at}v`, icon: <CloseIcon size={14} strokeWidth={2} />, title: t('feed.void'), sub });
    else if (e.name === 'invoice.einvoice') feed.push({ key: `${e.at}e`, icon: <PreviewIcon size={14} strokeWidth={2} />, title: t('feed.einvoice'), sub });
    else if (e.name === 'invoice.credit-note-created') feed.push({ key: `${e.at}c`, icon: <PlusIcon size={14} strokeWidth={2} />, title: t('feed.credit'), sub });
  }
  feed.push({ key: 'created', icon: <PlusIcon size={14} strokeWidth={2} />, title: d?.quote ? t('feed.createdFrom', { quote: `${d.quote.number ?? ''} v${d.quote.version}` }) : t('feed.created'), sub: [when(d?.createdAt ?? i.createdAt), d?.owner].filter(Boolean).join(' · ') });

  const menu = [
    ...(i.status !== 'DRAFT' && i.status !== 'VOID' && i.kind === 'INVOICE' ? [{ label: t('sendToCustomer.menu'), onSelect: () => sendNow.mutate(['whatsapp', 'email']) }] : []),
    ...(open && i.kind === 'INVOICE' ? [{ label: t('actions.creditNote'), onSelect: () => credit.mutate(undefined) }] : []),
    ...(i.status !== 'DRAFT' && i.status !== 'VOID' && !i.irn ? [{ label: t('actions.einvoice'), onSelect: () => einvoice.mutate(undefined) }] : []),
    ...(open ? [{ label: t('actions.void'), danger: true, onSelect: async () => { if (await confirm({ title: t('voidConfirm'), danger: true })) voidIt.mutate(undefined); } }] : []),
  ];
  const remindInput = { id: invoiceId, number: i.invoiceNumber, contact: contactName || null, amount: m(i.balanceDue), dueDate: i.dueDate };
  const einvStarted = !!i.irn || (!!i.eInvoiceStatus && i.eInvoiceStatus !== 'NOT_SUBMITTED');
  const companyLink = i.companyId && d?.company?.name ? (
    <Link href={`/${tenant}/objects/company/${i.companyId}`} className={recordLinkCls}><AccountsIcon size={14} strokeWidth={2} className="text-slate-strong" aria-hidden />{d.company.name}</Link>
  ) : null;

  const actions = (
    <>
      {i.status === 'DRAFT' && <button type="button" className={relPrimary} disabled={issue.isPending} onClick={() => issue.mutate(undefined)}><PaperPlaneIcon size={16} strokeWidth={2} aria-hidden />{t('actions.issue')}</button>}
      {canLink && (
        <DropdownMenu
          trigger={<button type="button" className={relPrimary} disabled={reminder.pending}><ConversationsIcon size={16} strokeWidth={2} aria-hidden />{t('action.remind')}</button>}
          items={[{ label: t('action.viaWhatsapp'), onSelect: () => reminder.send(remindInput, 'whatsapp') }, { label: t('action.viaEmail'), onSelect: () => reminder.send(remindInput, 'email') }]}
        />
      )}
      {canLink && <button type="button" className={relBtn} onClick={() => setPanel('record')}><RecordPaymentIcon size={16} strokeWidth={2} aria-hidden />{t('action.record')}</button>}
      {canLink && <button type="button" className={relBtn} onClick={() => setPanel('link')}><LinkIcon size={16} strokeWidth={2} aria-hidden />{t('action.copyLink')}</button>}
      <button type="button" className={relBtn} onClick={() => window.open(`/api/v1/invoices/${invoiceId}/pdf`, '_blank', 'noopener')}><PreviewIcon size={16} strokeWidth={2} aria-hidden />{t('action.pdf')}</button>
      <button type="button" className={relBtn} onClick={() => { window.location.href = `mailto:${d?.contact?.email ?? ''}?subject=${encodeURIComponent(`${isCredit ? t('creditNote') : t('invoice')} ${heading}`)}`; }}><EmailIcon size={16} strokeWidth={2} aria-hidden />{t('action.email')}</button>
      {menu.length > 0 && <DropdownMenu align="end" trigger={<button type="button" aria-label={t('action.more')} title={t('action.more')} className={ghostIconBtn}><MoreIcon size={18} strokeWidth={1.9} /></button>} items={menu} />}
      <AskAiButton record={{ object: 'invoice', id: invoiceId, label: i.invoiceNumber ?? undefined }} />
    </>
  );

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), { label: t('title'), href: `/${tenant}/invoices` }, heading]} />
      <HeadCard
        eyebrowText={isCredit ? t('creditNote') : t('invoice')}
        title={heading}
        mono
        pill={pill}
        context={<>{companyLink}{companyLink && ' · '}{contactName && <>{t('billedTo', { name: contactName })} · </>}{cur}{taxRate > 0 && <> · {t(i.taxInclusive ? 'vatIncluded' : 'vatAdded', { rate: String(taxRate) })}</>}</>}
        figureLabel={t('balanceDue')}
        figure={m(i.balanceDue)}
        actions={actions}
        trailing={at >= 0 ? (
          <>
            <span className="text-[13px] text-slate tabular-nums">{t('position', { n: at + 1, total: queue.length })}</span>
            <button type="button" aria-label={t('previous')} title={t('previous')} disabled={at <= 0} onClick={() => go(at - 1)} className={ghostIconBtn}><ChevronUpIcon size={18} strokeWidth={1.9} /></button>
            <button type="button" aria-label={t('next')} title={t('next')} disabled={at >= queue.length - 1} onClick={() => go(at + 1)} className={ghostIconBtn}><ChevronDownIcon size={18} strokeWidth={1.9} /></button>
          </>
        ) : undefined}
      >
        <StageStrip stages={stages} label={t('stages')} />
      </HeadCard>

      <DetailGrid
        left={
          <FactsCard title={t('details')}>
            <FactGroup title={t('group.billing')}>
              <Fact label={t('fact.billTo')}>{companyLink ?? '—'}</Fact>
              <Fact label={t('fact.contact')}>{d?.contact?.name && i.contactId ? <Link href={`/${tenant}/objects/person/${i.contactId}`} className={recordLinkCls}><NameDisc name={d.contact.name} />{d.contact.name}</Link> : '—'}</Fact>
              {d?.contact?.email && <Fact label={t('fact.email')}>{d.contact.email}</Fact>}
              {d?.poNumber && <Fact label={t('fact.po')}><span className="font-mono">{d.poNumber}</span></Fact>}
            </FactGroup>
            <FactGroup title={t('group.terms')}>
              <Fact label={t('fact.issued')}>{i.issueDate ? dayDate(i.issueDate, locale) : '—'}</Fact>
              <Fact label={t('fact.due')}>{i.dueDate ? `${dayDate(i.dueDate, locale)}${d?.paymentTerms ? ` · ${d.paymentTerms.days === 0 ? t('terms.onReceiptShort') : t('net', { days: d.paymentTerms.days ?? 0 })}` : d?.netDays && d.netDays > 0 ? ` · ${t('net', { days: d.netDays })}` : ''}` : '—'}</Fact>
              <Fact label={t('fact.currency')}>{cur} · {currencyName}</Fact>
              <Fact label={t('fact.payBy')}>{providers ? t('payByVia', { providers }) : t('payByTransfer')}</Fact>
            </FactGroup>
            {(d?.deal || d?.quote || d?.owner) && (
              <FactGroup title={t('group.linked')}>
                {d.deal && <Fact label={t('fact.deal')}><Link href={`/${tenant}/objects/opportunity/${d.deal.id}`} className="text-inherit no-underline hover:underline">{d.deal.name}</Link></Fact>}
                {d.quote && <Fact label={t('fact.quote')}><Link href={`/${tenant}/quotes/${d.quote.id}`} className={monoLinkCls}>{d.quote.number} v{d.quote.version}</Link></Fact>}
                {d.owner && <Fact label={t('fact.owner')}>{d.owner}</Fact>}
              </FactGroup>
            )}
          </FactsCard>
        }
        main={
          <>
            {panel === 'link' && canLink && <PaymentLinkCard invoice={{ id: invoiceId, invoiceNumber: i.invoiceNumber, currency: cur, dueDate: i.dueDate, balanceDue: i.balanceDue }} contactName={contactName} workspace={state.me?.memberships.find((x) => x.slug === tenant)?.name ?? ''} onClose={() => setPanel(null)} />}
            {panel === 'record' && canLink && (
              <DCard title={t('action.record')} action={<button type="button" aria-label={t('panel.close')} onClick={() => setPanel(null)} className="flex size-7 items-center justify-center text-slate"><CloseIcon size={13} /></button>}>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] font-medium text-slate">{t('amountReceived', { currency: cur })}</span>
                    <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`h-9 w-56 rounded-[8px] bg-transparent px-2.5 text-md tabular-nums outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)] ${RING}`} />
                  </label>
                  <button type="button" className={relPrimary} disabled={!Number(amount) || pay.isPending} onClick={() => pay.mutate(undefined)}>{t('action.record')}</button>
                </div>
              </DCard>
            )}
            <DCard
              title={t('lines')}
              action={<button type="button" className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-transparent px-3 text-md font-medium text-slate-strong hover:bg-surface-sunken" onClick={() => (d?.publicPath ? window.open(d.publicPath, '_blank', 'noopener') : window.open(`/api/v1/invoices/${invoiceId}/pdf`, '_blank', 'noopener'))}><ViewedIcon size={16} strokeWidth={2} aria-hidden />{t('previewAsCustomer')}</button>}
            >
              <div className="overflow-x-auto">
                <div className="min-w-[560px]">
                  <div className={`${GRID} ${HEAD}`}>
                    <span>{t('col.item')}</span><span className="text-right">{t('col.qty')}</span><span className="text-right">{t('col.unitPrice')}</span><span className="text-right">{t('col.vat')}</span><span className="text-right">{t('col.amount')}</span>
                  </div>
                  {(lines.data ?? []).map((l) => {
                    const p = l.productId ? productById.get(l.productId) : undefined;
                    const sub = minor(l.lineSubtotal);
                    const rate = sub > 0 ? Math.round((minor(l.lineTax) / sub) * 1000) / 10 : null;
                    return (
                      <div key={l.id} className={`${GRID} items-start border-b border-divider py-3 text-[14px]`}>
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="font-medium">{l.description}</span>
                          {(p?.sku || p?.description) && <span className="text-[12px] text-slate">{p?.sku && <span className="font-mono">{p.sku}</span>}{p?.sku && p?.description ? ' · ' : ''}{p?.description}</span>}
                        </span>
                        <span className="text-right tabular-nums">{Number(l.quantity)}</span>
                        <span className="text-right tabular-nums">{m(l.unitPrice)}</span>
                        <span className="text-right text-slate-strong">{rate === null ? '—' : `${rate}%`}</span>
                        <span className="text-right font-semibold tabular-nums">{m(l.lineSubtotal ?? l.lineTotal)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-end">
                <div className="w-[360px] max-sm:w-full">
                  {([[t('totals.net'), m(i.subtotal)], [t('totals.vat', { rate: String(taxRate) }), m(i.taxTotal)], ...(minor(i.whtTotal) > 0 ? [[t('totals.wht'), m(i.whtTotal)]] : []), [t('totals.total'), m(i.total)], [t('totals.paid'), m(i.amountPaid)]] as string[][]).map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-6 py-1 text-[14px]"><span className="text-slate-strong">{label}</span><span className="tabular-nums">{value}</span></div>
                  ))}
                  <div className="mt-2 flex justify-between gap-6 border-t border-ink pt-3 text-[16px] font-semibold"><span>{t('totals.balance')}</span><span className="tabular-nums" data-testid="balance">{m(i.balanceDue)}</span></div>
                </div>
              </div>
              {i.notes && <NoteBlock label={t('noteToCustomer')}>{i.notes}</NoteBlock>}
            </DCard>
            <DCard title={t('payments')} gap={2} action={canLink ? <button type="button" className={linkBtn} onClick={() => setPanel('record')}><PlusIcon size={16} strokeWidth={2} aria-hidden />{t('action.record')}</button> : undefined}>
              {!pays.length ? <p className="m-0 text-md text-slate-strong">{t('noPayments')}</p> : (
                <div className="overflow-x-auto">
                  <div className="min-w-[520px]">
                    <div className={`${PAY_GRID} ${HEAD}`}><span>{t('pay.date')}</span><span>{t('pay.method')}</span><span>{t('pay.reference')}</span><span className="text-right">{t('pay.amount')}</span><span>{t('pay.status')}</span></div>
                    {pays.map((p) => {
                      const paidAt = p.paidAt ?? (p.createdAt as string | undefined);
                      const kind = methodKind(p.method);
                      return (
                        <div key={p.id} className={`${PAY_GRID} items-center border-b border-divider py-2.5 text-[14px] last:border-b-0`}>
                          <span className="tabular-nums">{paidAt ? dayTime(paidAt, locale, f.timeZone) : '—'}</span>
                          <span>{kind === 'other' ? (p.method ?? p.provider) : t(`latest.method.${kind}`)}</span>
                          <span className="truncate font-mono text-[12px] text-slate-strong">{p.provider} · {p.reference}</span>
                          <span className={`text-right tabular-nums ${p.status === 'FAILED' ? 'text-slate line-through' : 'font-semibold'}`}>{m(p.amount)}</span>
                          <span className={p.status === 'SUCCEEDED' ? 'text-jade-text' : 'text-slate'}>{t(`pay.${p.status}`)}</span>
                        </div>
                      );
                    })}
                    <div className="flex justify-between pt-3 text-[13px] text-slate"><span>{t('pay.received', { count: received.length })}</span><span className="tabular-nums">{m(i.amountPaid)}</span></div>
                  </div>
                </div>
              )}
            </DCard>
            {i.kind === 'INVOICE' && i.status !== 'DRAFT' && <PaymentLinksCard invoiceId={invoiceId} canCancel={has('PAYMENT_LINK_CREATE')} />}
          </>
        }
        right={
          <>
            <DCard title={t('balance')} gap={2}>
              <div className="flex justify-between text-md"><span className="text-slate-strong">{t('totals.total')}</span><span className="tabular-nums">{m(i.total)}</span></div>
              <div className="flex justify-between text-md"><span className="text-slate-strong">{t('totals.paid')}</span><span className="tabular-nums">{m(i.amountPaid)}</span></div>
              <div className="flex justify-between text-md"><span className="text-slate-strong">{t('balance')}</span><span className="font-semibold tabular-nums">{m(i.balanceDue)}</span></div>
              <span className="block h-1.5 rounded-[3px] bg-divider"><span className="block h-full rounded-[3px] bg-jade" style={{ width: `${pct}%` }} /></span>
              <span className="text-[13px] text-slate tabular-nums">{late ? t('percentPaidLate', { pct, count: lateDays }) : t('percentPaid', { pct })}</span>
            </DCard>
            {einvStarted && (
              <DCard title={t('einvoice.title')} gap={2}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-md text-slate-strong">
                  <span>{t('einvoice.submitted')}</span>
                  {(i.eInvoiceStatus === 'ACCEPTED' || i.irn) && <><span aria-hidden className="text-text-disabled">→</span><span>{t('einvoice.validated')}</span></>}
                </div>
                {i.irn && (
                  <span className="flex items-center gap-1.5 text-[13px]">IRN<span className="rounded-[4px] bg-surface-sunken px-1.5 py-px font-mono text-[12px] shadow-[inset_0_0_0_1px_var(--k-divider)]">{i.irn}</span>
                    <button type="button" aria-label={t('einvoice.copyIrn')} onClick={() => { void navigator.clipboard?.writeText(i.irn ?? ''); notify.success(t('copied')); }} className="flex size-6 items-center justify-center text-slate"><CopyIcon size={13} strokeWidth={2} /></button>
                  </span>
                )}
                {i.qrPayload && <span className="text-[13px] text-slate">{t('einvoice.qr')}</span>}
              </DCard>
            )}
            <DCard
              title={t('reminders.title')}
              gap={1}
              action={canLink && d?.autoReminders?.workspaceEnabled ? <Switch aria-label={t('reminders.toggle')} checked={d.autoReminders?.enabled} disabled={toggleAuto.isPending} onCheckedChange={(c) => toggleAuto.mutate(c)} /> : undefined}
            >
              {!d?.reminders.length && !d?.autoReminders?.next && <p className="m-0 py-1 text-md text-slate-strong">{open ? t('reminders.none') : t('reminders.noneClosed')}</p>}
              {[...(d?.reminders ?? [])].reverse().map((r) => r.auto ? (
                <FeedItem
                  key={`${r.at}a`}
                  icon={<CheckIcon size={14} strokeWidth={2} />}
                  title={`${stepName(r)} · ${channelInline(r.channel)}`}
                  sub={r.state === 'failed' ? t('reminders.failed', { date: shortOnly(r.at) }) : `${t('reminders.sent', { date: shortOnly(r.at) })}${r.state && r.state !== 'sent' ? ` · ${t(`reminders.state.${r.state}`)}` : ''}`}
                />
              ) : (
                <FeedItem key={`${r.at}m`} icon={r.channel === 'whatsapp' ? <ConversationsIcon size={14} strokeWidth={2} /> : <EmailIcon size={14} strokeWidth={2} />} title={t(r.channel === 'whatsapp' ? 'reminders.whatsapp' : 'reminders.email')} sub={`${t('reminders.sent', { date: when(r.at) })}${r.by ? ` · ${r.by}` : ''}`} />
              ))}
              {d?.autoReminders?.next && (
                <FeedItem icon={<ClockIcon size={14} strokeWidth={2} />} title={`${t('reminders.next', { step: stepName(d.autoReminders?.next) })} · ${channelInline(d.autoReminders?.next.channel)}`} sub={nextAt(d.autoReminders?.next.at)} />
              )}
              {open && d?.autoReminders && !d.autoReminders.enabled && d.autoReminders?.workspaceEnabled && <p className="m-0 py-1 text-[13px] text-slate">{t('reminders.off')}</p>}
              {open && d?.autoReminders && !d.autoReminders.workspaceEnabled && <p className="m-0 py-1 text-[13px] text-slate">{t('reminders.workspaceOff')}</p>}
            </DCard>
            <DCard title={t('activity')} gap={1}>
              {feed.map((e) => <FeedItem key={e.key} icon={e.icon} title={e.title} sub={e.sub} />)}
            </DCard>
          </>
        }
      />
      {!detail.isLoading && !d && <EmptyState title={t('detailFailed')} />}
    </RelayPage>
  );
}
