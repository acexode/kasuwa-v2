'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AccountsIcon, BankTransferIcon, CardIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, CloseIcon, ConversationsIcon, CopyIcon, DropdownMenu, EmailIcon, FileTextIcon, initials, InvoicesIcon, LockIcon,
  MoreIcon, PreviewIcon, RecordPaymentIcon, Select, Skeleton,
} from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useTitle } from '@/features/fields/titles';
import { useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';
import { DButton, dayDate, IconBtn, Kbd, plain, RecordRef, RING, SectionLabel } from '@/features/quotes/design';

type Invoice = Row & {
  invoiceNumber: string | null; kind: string; status: string; currency: string; issueDate: string | null; dueDate: string | null; subtotal: Money | null; taxTotal: Money | null; whtTotal: Money | null;
  total: Money | null; amountPaid: Money | null; balanceDue: Money | null; irn: string | null; eInvoiceStatus: string; qrPayload: string | null; creditedInvoiceId: string | null; taxInclusive?: boolean;
  companyId?: string | null; contactId?: string | null; quoteId?: string | null; salesOrderId?: string | null; notes?: string | null;
};
type Line = Row & { description: string | null; quantity: string; unitPrice: Money | null; lineTotal: Money | null };
type Payment = Row & { amount: Money | null; provider: string; reference: string; status: string; paidAt: string | null; method: string | null };
type PayLink = { id: string; url: string; reference: string; provider: string; amount: Money };

const STAGES = ['draft', 'sent', 'partPaid', 'paid'] as const;
const stageIndex = (s: string) => (s === 'DRAFT' ? 0 : s === 'ISSUED' ? 1 : s === 'PARTIALLY_PAID' ? 2 : s === 'PAID' ? 3 : -1);
const HEAD = 'flex h-7 items-center px-2.5 text-[11px] font-medium tracking-[0.06em] whitespace-nowrap text-slate bg-surface-sunken border-b border-ring';
const CELL = 'flex items-center gap-1.5 border-b border-divider px-2.5 text-[13px] tabular-nums whitespace-nowrap overflow-hidden min-w-0';

const methodKind = (method: string | null) => {
  const m = (method ?? '').toLowerCase();
  return m.includes('card') ? 'card' : m.includes('transfer') || m.includes('bank') ? 'transfer' : 'other';
};

function Section({ title, count, children, bordered = true }: { title: string; count?: number; children: ReactNode; bordered?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <section className={`flex flex-col py-3.5 ${bordered ? 'border-b border-divider' : ''}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 pb-2 text-left text-[13.5px] font-semibold text-ink">
        <ChevronDownIcon size={12} className={open ? '' : '-rotate-90'} />{title}
        {count !== undefined && <span className="font-normal text-slate tabular-nums">{count}</span>}
      </button>
      {open && children}
    </section>
  );
}

function Fact({ label, children, extra }: { label: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-1.5">
      <span className="text-[12px] text-slate">{label}{extra}</span>
      <span className="min-h-5 text-[14px] leading-[1.45]">{children}</span>
    </div>
  );
}

function FactGroup({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="flex flex-col border-b border-divider pt-3.5 pb-1.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 pb-1.5 text-left text-[11px] font-semibold tracking-[0.08em] text-slate">
        {title}<span className="ml-auto flex"><ChevronDownIcon size={12} className={open ? '' : '-rotate-90'} /></span>
      </button>
      {open && children}
    </section>
  );
}

function Ref({ object, id, icon, round }: { object: string; id?: string | null; icon: ReactNode; round?: boolean }) {
  const title = useTitle({ kind: 'record', object }, id);
  const label = title.data?.label;
  if (!label) return <span className="text-text-disabled">—</span>;
  return <RecordRef icon={round ? <span className="text-[9px] font-bold">{initials(label)}</span> : icon} round={round}>{label}</RecordRef>;
}

/** The in-page payment link composer: create the link, then share it on WhatsApp or by email. */
function PaymentLinkCard({ invoice, contactName, workspace, onClose }: { invoice: Invoice; contactName: string; workspace: string; onClose: () => void }) {
  const t = useTranslations('invoices');
  const f = useFormat();
  const locale = useLocale();
  const balance = invoice.balanceDue ?? { amountMinor: '0', currencyCode: invoice.currency };
  const [provider, setProvider] = useState('');
  const [made, setMade] = useState<PayLink | null>(null);
  const create = useCommerceAction(() => api.post<{ data: PayLink }>('/payment-links', { invoiceId: invoice.id, provider: provider || undefined, amountMinor: balance.amountMinor }), { onDone: (r) => setMade(r.data) });
  const money = f.money(made?.amount ?? balance);
  const url = made?.url.replace(/^https?:\/\//, '') ?? '';
  const message = made ? t('ui.message', { name: contactName.split(' ')[0] ?? contactName, number: invoice.invoiceNumber ?? '', workspace, amount: money, date: invoice.dueDate ? new Date(invoice.dueDate).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '', url }) : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(made?.url ?? ''); notify.success(t('ui.copied')); } catch { notify.error(new Error(t('ui.copyFailed'))); }
  };
  return (
    <section aria-label={t('actions.paymentLink')} className="flex flex-col gap-3 rounded-[12px] p-4 shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
      <div className="flex items-center gap-2">
        <span className="text-[14px] font-semibold">{t('actions.paymentLink')}</span>
        {made && <span className="text-[12.5px] text-slate">{t('ui.createdNow', { provider: made.provider })}</span>}
        <button type="button" aria-label={t('link.close')} onClick={onClose} className="ml-auto flex size-7 items-center justify-center text-slate"><CloseIcon size={13} /></button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1"><span className="text-[12px] font-medium text-slate">{t('link.amount')}</span><span className={`flex h-[34px] items-center rounded-[8px] px-2.5 text-[14px] ${RING}`}><span className="font-semibold tabular-nums">{money}</span><span className="ml-auto text-[12px] text-slate">{t('ui.fullBalance')}</span></span></div>
        <div className="flex flex-col gap-1"><span className="text-[12px] font-medium text-slate">{t('ui.expires')}</span><span className={`flex h-[34px] items-center rounded-[8px] px-2.5 text-[14px] ${RING}`}>{invoice.dueDate ? t('ui.expiresWith', { date: dayDate(invoice.dueDate, locale, { year: false }) }) : t('ui.noExpiry')}</span></div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[12px] text-slate">{t('ui.canPayBy')}</span>
        {(['card', 'transfer', 'ussd', 'momo'] as const).map((k) => {
          const on = k !== 'momo';
          return (
            <span key={k} className={`inline-flex h-[26px] items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] font-medium ${on ? 'bg-jade-tint shadow-[inset_0_0_0_1px_var(--k-jade)]' : `bg-surface ${RING}`}`}>
              {on && <CheckIcon size={11} />}{t(`ui.method.${k}`)}
            </span>
          );
        })}
      </div>
      {made ? (
        <>
          <div className="flex h-[38px] items-center gap-2 rounded-[8px] bg-surface-sunken pr-1.5 pl-3 shadow-[inset_0_0_0_1px_var(--k-divider)]">
            <span className="font-mono text-[13px]">{url}</span><span className="flex-1" />
            <DButton variant="secondary" className="!h-7" onClick={() => void copy()}>{t('ui.copy')}</DButton>
          </div>
          <div className="flex flex-col gap-1.5 rounded-r-[8px] bg-surface py-2.5 pr-3 pl-3 shadow-[inset_2px_0_0_var(--k-ring-control)]">
            <span className="flex items-center gap-1.5 text-[12px] text-slate"><ConversationsIcon size={13} />{t('ui.whatsappTo', { name: contactName })}</span>
            <span className="text-[13.5px] leading-[1.55]">{message}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[12.5px] text-slate">{t('ui.autoMatch')}</span><span className="flex-1" />
            <DButton variant="secondary" onClick={() => { window.location.href = `mailto:?subject=${encodeURIComponent(invoice.invoiceNumber ?? '')}&body=${encodeURIComponent(message)}`; }}>{t('ui.sendEmail')}</DButton>
            <button type="button" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener')} className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-ink px-3 text-[13.5px] font-semibold whitespace-nowrap text-surface">{t('ui.shareWhatsapp')}<span className="font-mono text-[11px] font-medium opacity-70">⌘↵</span></button>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <span className="text-[12.5px] text-slate">{t('ui.autoMatch')}</span><span className="flex-1" />
          <Select aria-label={t('link.provider')} className="!h-8 min-w-44" value={provider} placeholder={t('link.defaultProvider')} onValueChange={setProvider} options={['log', 'paystack', 'flutterwave'].map((p) => ({ value: p, label: t(`link.providers.${p}`) }))} />
          <button type="button" disabled={create.isPending} onClick={() => create.mutate(undefined)} className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-jade px-3 text-[13.5px] font-semibold whitespace-nowrap text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:bg-surface-sunken disabled:text-text-disabled">{t('link.create')}</button>
        </div>
      )}
    </section>
  );
}

/** Invoice record: three columns (facts, activity, context) with the payment link composer inline. */
export function InvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations('invoices');
  const f = useFormat();
  const locale = useLocale();
  const confirm = useConfirm();
  const { state } = useAuth();
  const tenant = getTenant();
  const inv = useCommerceGet<Invoice>(`/records/invoice/${invoiceId}`);
  const lines = useRecords<Line>('invoiceLine', { filter: { invoiceId: { eq: invoiceId } }, sort: 'position:asc' });
  const payments = useRecords<Payment>('payment', { filter: { invoiceId: { eq: invoiceId } }, sort: 'createdAt:desc' });
  const unpaid = useRecords<Invoice>('invoice', { filter: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }, sort: 'dueDate:asc' });
  const [panel, setPanel] = useState<null | 'link' | 'record'>(null);
  const [amount, setAmount] = useState('');
  const issue = useCommerceAction(() => api.post(`/invoices/${invoiceId}/issue`), { success: t('issued') });
  const voidIt = useCommerceAction(() => api.post(`/invoices/${invoiceId}/void`), { success: t('voided') });
  const credit = useCommerceAction(() => api.post(`/invoices/${invoiceId}/credit-note`, {}), { success: t('creditCreated') });
  const einvoice = useCommerceAction(() => api.post(`/invoices/${invoiceId}/einvoice`), { success: t('einvoiceDone') });
  const pay = useCommerceAction(() => api.post(`/invoices/${invoiceId}/payments`, { amountMinor: String(Math.round(Number(amount) * 100)), method: 'bank_transfer' }), { success: t('paymentRecorded'), onDone: () => { setAmount(''); setPanel(null); } });
  const i = inv.data;
  const contact = useTitle({ kind: 'record', object: 'person' }, i?.contactId);
  const open = i?.status === 'ISSUED' || i?.status === 'PARTIALLY_PAID';

  const queue = useMemo(() => (unpaid.data ?? []).map((r) => r.id), [unpaid.data]);
  const at = queue.indexOf(invoiceId);
  const canLink = open && i?.kind === 'INVOICE';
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
  const m = (v: Money | null) => (v ? f.money(v) : '-');
  const cur = i.currency;
  const minor = (v: Money | null) => Number(v?.amountMinor ?? 0);
  const net = minor(i.subtotal);
  const taxRate = net > 0 ? Math.round((minor(i.taxTotal) / net) * 1000) / 10 : 0;
  const pct = minor(i.total) > 0 ? Math.min(100, Math.round((minor(i.amountPaid) / minor(i.total)) * 100)) : 0;
  const dueDays = i.dueDate ? Math.round((new Date(i.dueDate).getTime() - Date.now()) / 86400000) : null;
  const stage = stageIndex(i.status);
  const pays = payments.data ?? [];
  const received = pays.filter((p) => p.status === 'SUCCEEDED');
  const failed = pays.filter((p) => p.status === 'FAILED');
  const workspace = state.me?.memberships.find((x) => x.slug === tenant)?.name ?? '';
  const heading = `${i.kind === 'CREDIT_NOTE' ? t('creditNote') : t('invoice')} ${i.invoiceNumber ?? t('draft')}`;
  const einvStarted = !!i.irn || (!!i.eInvoiceStatus && i.eInvoiceStatus !== 'NOT_SUBMITTED');
  const lastPaid = received[0];
  const dot = <span aria-hidden className="text-text-disabled"> · </span>;
  const menu = [
    ...(open && i.kind === 'INVOICE' ? [{ label: t('actions.creditNote'), onSelect: () => credit.mutate(undefined) }] : []),
    ...(i.status !== 'DRAFT' && i.status !== 'VOID' && !i.irn ? [{ label: t('actions.einvoice'), onSelect: () => einvoice.mutate(undefined) }] : []),
    ...(open ? [{ label: t('actions.void'), onSelect: async () => { if (await confirm({ title: t('voidConfirm'), danger: true })) voidIt.mutate(undefined); } }] : []),
  ];

  return (
    <div className="flex min-h-full flex-col bg-surface text-ink">
      <BreadcrumbSlot>
        <nav aria-label={t('title')} className="flex items-center gap-2 text-[13.5px] whitespace-nowrap">
          <span className="text-slate-strong">{t('ui.sales')}</span><span aria-hidden className="text-text-disabled">/</span>
          <Link href={`/${tenant}/invoices`} className="text-slate-strong">{t('title')}</Link><span aria-hidden className="text-text-disabled">/</span>
          <span aria-current="page" className="font-medium text-ink">{i.invoiceNumber ?? t('draft')}</span>
        </nav>
      </BreadcrumbSlot>
      <div className="border-b border-ring px-7 pt-4 pb-[18px] max-sm:px-4">
        <div className="flex h-[26px] items-center justify-between">
          <span className="text-[12px] font-medium tracking-[0.06em] text-slate">{`${i.kind === 'CREDIT_NOTE' ? t('creditNote') : t('invoice')} · ${i.invoiceNumber ?? t('draft')}`.toUpperCase()}</span>
          {at >= 0 && (
            <span className="inline-flex items-center gap-2 text-[12.5px] text-slate">
              <span className="tabular-nums">{t('ui.position', { n: at + 1, total: queue.length })}</span>
              <span className="inline-flex gap-0.5">
                <button type="button" aria-label={t('ui.previous')} title={t('ui.previous')} disabled={at <= 0} onClick={() => go(at - 1)} className="flex size-[26px] items-center justify-center rounded-[7px] border border-ring-control bg-surface text-slate-strong disabled:text-text-disabled"><ChevronUpIcon size={13} /></button>
                <button type="button" aria-label={t('ui.next')} title={t('ui.next')} disabled={at >= queue.length - 1} onClick={() => go(at + 1)} className="flex size-[26px] items-center justify-center rounded-[7px] border border-ring-control bg-surface text-slate-strong disabled:text-text-disabled"><ChevronDownIcon size={13} /></button>
              </span>
            </span>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-4">
          <span aria-hidden className={`flex size-12 flex-none items-center justify-center rounded-[12px] bg-surface-sunken text-slate-strong ${RING}`}><InvoicesIcon size={28} /></span>
          <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-1.5">
            <h1 className="m-0 text-[length:var(--k-type-title,32px)] leading-[1.15] font-semibold tracking-[-0.025em] max-sm:text-2xl">{heading} · <span className="font-semibold whitespace-nowrap tabular-nums">{m(i.total)}</span></h1>
            <p className="m-0 text-[14px] leading-normal text-slate-strong">
              <Ref object="company" id={i.companyId} icon={<AccountsIcon size={12} />} />
              {dot}{t('ui.balanceLabel')} <strong className="font-semibold tabular-nums">{m(i.balanceDue)}</strong>
              {i.dueDate && <>{dot}{t('ui.due', { date: dayDate(i.dueDate, locale, { year: false }) })}{dueDays !== null ? ` · ${dueDays >= 0 ? t('ui.inDays', { count: dueDays }) : t('ui.overdue', { count: -dueDays })}` : ''}</>}
              {dot}{cur}{taxRate > 0 && <> · {t(i.taxInclusive ? 'ui.vatIncluded' : 'ui.vatAdded', { rate: String(taxRate) })}</>}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {canLink && <DButton variant="primary" onClick={() => setPanel('link')}><span className="inline-flex items-center gap-2.5">{t('actions.paymentLink')}<Kbd tone="onPrimary">P</Kbd></span></DButton>}
            {i.status === 'DRAFT' && <DButton variant="primary" disabled={issue.isPending} onClick={() => issue.mutate(undefined)}>{t('actions.issue')}</DButton>}
            <AskAiButton record={{ object: 'invoice', id: invoiceId, label: i.invoiceNumber ?? undefined }} />
            {canLink && <IconBtn label={t('ui.recordPayment')} onClick={() => setPanel('record')}><RecordPaymentIcon size={16} /></IconBtn>}
            <IconBtn label={t('ui.emailInvoice')} onClick={() => { window.location.href = `mailto:?subject=${encodeURIComponent(heading)}`; }}><EmailIcon size={16} /></IconBtn>
            <IconBtn label={t('ui.downloadPdf')} onClick={() => window.open(`/api/v1/invoices/${invoiceId}/pdf`, '_blank', 'noopener')}><PreviewIcon size={16} /></IconBtn>
            <DropdownMenu
              align="end"
              trigger={<button type="button" aria-label={t('ui.more')} title={t('ui.more')} className="flex size-9 items-center justify-center rounded-[10px] border border-ring-control bg-surface text-slate-strong"><MoreIcon size={16} /></button>}
              items={menu}
            />
          </div>
        </div>
        <nav aria-label={t('ui.stage')} className="flex gap-1.5 pt-4">
          {STAGES.map((s, k) => {
            const done = stage > k;
            const current = stage === k;
            return (
              <span key={s} aria-current={current ? 'step' : undefined} className="flex flex-1 flex-col gap-1.5">
                <span className="flex h-1 items-end"><span className={`block w-full rounded-[1px] ${current ? 'h-1 bg-jade' : done ? 'h-0.5 bg-slate-strong' : 'h-0.5 bg-ring-control'}`} /></span>
                <span className="inline-flex items-center gap-1 text-[12.5px] whitespace-nowrap">{done && <CheckIcon size={11} />}<span className={current ? 'font-semibold text-ink' : done ? 'text-slate' : 'text-slate-strong'}>{t(`ui.stages.${s}`)}</span></span>
              </span>
            );
          })}
        </nav>
        {einvStarted && (
          <div className="mt-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[10px] px-3.5 py-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('ui.einvoiceLabel')}</span>
            <span className="inline-flex items-center gap-[5px] text-slate-strong"><CheckIcon size={12} />{t('ui.submitted')}</span>
            {(i.eInvoiceStatus === 'ACCEPTED' || i.irn) && <><span className="text-text-disabled">→</span><span className="inline-flex items-center gap-[5px] text-slate-strong"><CheckIcon size={12} />{t('ui.validated')}</span></>}
            {i.irn && (
              <>
                <span className="text-text-disabled">·</span>
                <span className="inline-flex items-center gap-1.5">IRN<span className="rounded-[4px] bg-surface-sunken px-1.5 py-px font-mono text-[12.5px] shadow-[inset_0_0_0_1px_var(--k-divider)]">{i.irn}</span>
                  <button type="button" aria-label={t('ui.copyIrn')} onClick={() => { void navigator.clipboard?.writeText(i.irn ?? ''); }} className="flex size-6 items-center justify-center text-slate"><CopyIcon size={13} /></button></span>
              </>
            )}
            {i.qrPayload && <span className="ml-auto text-slate">{t('ui.qrStamped')}</span>}
          </div>
        )}
      </div>

      <div className="grid grid-cols-[300px_minmax(0,1fr)_290px] items-start max-xl:grid-cols-[260px_minmax(0,1fr)] max-lg:grid-cols-1">
        <aside aria-label={t('ui.facts')} className="min-h-[900px] border-r border-ring pt-1 pr-6 pb-6 pl-7 max-lg:min-h-0 max-lg:border-r-0 max-lg:px-4">
          <FactGroup title={t('ui.billing')}>
            <Fact label={t('ui.billTo')}><Ref object="company" id={i.companyId} icon={<AccountsIcon size={12} />} /></Fact>
            <Fact label={t('ui.contact')}><Ref object="person" id={i.contactId} round icon={null} /></Fact>
            <Fact label={t('ui.currency')} extra={i.quoteId ? <span className="ml-2 inline-flex items-center gap-1 text-[11.5px] text-slate"><LockIcon size={11} />{t('ui.setByQuote')}</span> : null}>{cur} · {new Intl.DisplayNames(locale, { type: 'currency' }).of(cur) ?? cur}</Fact>
          </FactGroup>
          <FactGroup title={t('ui.dates')}>
            <Fact label={t('ui.issued')}>{i.issueDate ? dayDate(i.issueDate, locale) : '—'}</Fact>
            <Fact label={t('ui.dueLabel')}>{i.dueDate ? `${dayDate(i.dueDate, locale)}${dueDays !== null && dueDays >= 0 ? ` · ${t('ui.daysCount', { count: dueDays })}` : ''}` : '—'}</Fact>
          </FactGroup>
          {(i.quoteId || i.notes) && (
            <FactGroup title={t('ui.system')}>
              {i.quoteId && <Fact label={t('ui.created')}><span className="inline-flex items-center gap-1.5"><FileTextIcon size={13} />{t('ui.fromQuote')} <Ref object="quote" id={i.quoteId} icon={<FileTextIcon size={12} />} /></span></Fact>}
              {i.notes && <Fact label={t('ui.notes')}>{i.notes}</Fact>}
            </FactGroup>
          )}
        </aside>

        <section aria-label={t('ui.activity')} className="min-w-0 px-6 pt-[18px] pb-6 max-sm:px-4">
          {panel === 'link' && canLink && <PaymentLinkCard invoice={i} contactName={contact.data?.label ?? ''} workspace={workspace} onClose={() => setPanel(null)} />}
          {panel === 'record' && canLink && (
            <section aria-label={t('ui.recordPayment')} className="flex flex-col gap-3 rounded-[12px] p-4 shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
              <div className="flex items-center gap-2"><span className="text-[14px] font-semibold">{t('ui.recordPayment')}</span><button type="button" aria-label={t('link.close')} onClick={() => setPanel(null)} className="ml-auto flex size-7 items-center justify-center text-slate"><CloseIcon size={13} /></button></div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1"><span className="text-[12px] font-medium text-slate">{t('manual.amount', { currency: cur })}</span>
                  <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`h-[34px] w-56 rounded-[8px] bg-transparent px-2.5 text-[14px] tabular-nums outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)] ${RING}`} /></label>
                <DButton variant="primary" disabled={!Number(amount) || pay.isPending} onClick={() => pay.mutate(undefined)}>{t('manual.record')}</DButton>
              </div>
            </section>
          )}

          <div className={`flex flex-col gap-3 ${panel ? 'mt-[22px]' : ''}`}>
            <SectionLabel>{t('ui.lines').toUpperCase()}</SectionLabel>
            <div role="table" className="grid grid-cols-[minmax(0,1fr)_auto] overflow-hidden rounded-[10px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
              <span role="columnheader" className={HEAD}>{t('line.item').toUpperCase()}</span>
              <span role="columnheader" className={`${HEAD} justify-end`}>{t('ui.amountCol', { symbol: cur }).toUpperCase()}</span>
              {lines.data?.map((l) => (
                <div key={l.id} className="contents">
                  <span role="cell" className={`${CELL} h-[46px]`}><span className="flex flex-col leading-[1.3]"><span>{l.description}</span>{Number(l.quantity) !== 1 && <span className="text-[12px] text-slate">{t('ui.qtyAt', { qty: Number(l.quantity), unit: m(l.unitPrice) })}</span>}</span></span>
                  <span role="cell" className={`${CELL} h-[46px] justify-end`}>{l.lineTotal ? plain(l.lineTotal.amountMinor, locale) : '-'}</span>
                </div>
              ))}
            </div>
            <div className="ml-auto w-[300px] max-sm:w-full">
              {([[t('ui.net'), m(i.subtotal), 'net'], [t('ui.vat', { rate: String(taxRate) }), m(i.taxTotal), 'tax'], ...(i.whtTotal && i.whtTotal.amountMinor !== '0' ? [[t('totals.wht'), m(i.whtTotal), 'wht']] : [])] as string[][]).map(([label, value, id]) => (
                <div key={id} className="flex justify-between py-[3px] text-[13.5px] text-slate-strong"><span>{label}</span><span className="font-medium whitespace-nowrap tabular-nums text-ink">{value}</span></div>
              ))}
              <div className="mt-1 flex justify-between border-t border-ink pt-2 pb-0.5 text-[16px] font-semibold"><span>{t('ui.totalIn', { currency: cur })}</span><span className="whitespace-nowrap tabular-nums">{m(i.total)}</span></div>
              <div className="flex justify-between py-[3px] text-[13.5px] text-slate-strong"><span>{t('totals.paid')}</span><span className="font-medium whitespace-nowrap tabular-nums text-ink">{minor(i.amountPaid) > 0 ? `−${m(i.amountPaid)}` : m(i.amountPaid)}</span></div>
              <div className="mt-1 flex justify-between border-t border-ink pt-2 pb-0.5 text-[16px] font-semibold"><span>{t('totals.balance')}</span><span className="whitespace-nowrap tabular-nums" data-testid="balance">{m(i.balanceDue)}</span></div>
            </div>
          </div>

          <div className="mt-[22px] flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2"><SectionLabel>{t('payments').toUpperCase()}</SectionLabel>{pays.length > 0 && <span className="text-[12px] text-slate">{t('ui.paymentSummary', { received: received.length, failed: failed.length })}</span>}</div>
            {!pays.length ? <p className="text-[13px] text-slate">{t('noPayments')}</p> : (
              <div role="table" className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto_auto] overflow-hidden rounded-[10px] shadow-[inset_0_0_0_1px_var(--k-ring)] max-sm:overflow-x-auto">
                {([['date', ''], ['method', ''], ['reference', ''], ['amount', 'justify-end'], ['status', '']] as const).map(([k, cls]) => (
                  <span key={k} role="columnheader" className={`${HEAD} ${cls}`}>{(k === 'amount' ? t('ui.amountCol', { symbol: cur }) : t(`ui.pay.${k}`)).toUpperCase()}</span>
                ))}
                {pays.map((p) => {
                  const when = p.paidAt ?? (p.createdAt as string | undefined);
                  const bad = p.status === 'FAILED';
                  const kind = methodKind(p.method);
                  return (
                    <div key={p.id} className="contents">
                      <span role="cell" className={`${CELL} h-[34px]`}>{when ? `${new Date(when).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${f.time(when)}` : '—'}</span>
                      <span role="cell" className={`${CELL} h-[34px]`}>{kind === 'transfer' ? <BankTransferIcon size={14} /> : kind === 'card' ? <CardIcon size={14} /> : null}{p.method ? t(`ui.methodName.${kind}`) : p.provider}</span>
                      <span role="cell" className={`${CELL} h-[34px]`}><span className="font-mono text-[12px]">{p.provider} · {p.reference}</span></span>
                      <span role="cell" className={`${CELL} h-[34px] justify-end`}><span className={bad ? 'text-slate line-through' : 'font-semibold'}>{p.amount ? plain(p.amount.amountMinor, locale) : '-'}</span></span>
                      <span role="cell" className={`${CELL} h-[34px]`}><span className={p.status === 'SUCCEEDED' ? 'text-jade-text' : 'text-slate'}>{t(`ui.payStatus.${p.status}`)}</span></span>
                    </div>
                  );
                })}
                <span className="flex h-[30px] items-center bg-surface-sunken px-2.5" /><span className="flex h-[30px] items-center bg-surface-sunken px-2.5" />
                <span className="flex h-[30px] items-center bg-surface-sunken px-2.5 text-[12px] text-slate">{t('totals.paid')}</span>
                <span className="flex h-[30px] items-center justify-end bg-surface-sunken px-2.5 text-[12px] whitespace-nowrap text-slate tabular-nums">{plain(i.amountPaid?.amountMinor, locale)}</span>
                <span className="flex h-[30px] items-center bg-surface-sunken px-2.5" />
              </div>
            )}
          </div>
        </section>

        <aside aria-label={t('ui.context')} className="min-h-[900px] border-l border-ring px-6 pt-1 pb-6 max-xl:col-span-2 max-xl:min-h-0 max-xl:border-t max-xl:border-l-0 max-lg:col-span-1 max-lg:px-4">
          <Section title={t('ui.balance')}>
            <div className="flex flex-col gap-1 text-[13.5px]">
              <div className="flex justify-between py-[3px]"><span className="text-slate-strong">{t('ui.total')}</span><span className="font-medium whitespace-nowrap tabular-nums">{m(i.total)}</span></div>
              <div className="flex justify-between py-[3px]"><span className="text-slate-strong">{t('totals.paid')}</span><span className="font-medium whitespace-nowrap tabular-nums">{m(i.amountPaid)}</span></div>
              <div className="flex justify-between py-[3px]"><span className="text-slate-strong">{t('ui.balanceLabel')}</span><span className="font-semibold whitespace-nowrap tabular-nums">{m(i.balanceDue)}</span></div>
              <span className="mt-1.5 block h-1 rounded-[2px] bg-divider"><span className="block h-full rounded-[2px] bg-slate-strong" style={{ width: `${pct}%` }} /></span>
              <span className="text-[12px] text-slate">{t('ui.percentPaid', { pct })}</span>
            </div>
          </Section>
          {(i.quoteId || i.creditedInvoiceId) && (
            <Section title={t('ui.related')} count={(i.quoteId ? 1 : 0) + (i.creditedInvoiceId ? 1 : 0)}>
              {i.quoteId && <div className="flex items-center gap-2 py-[5px]"><Ref object="quote" id={i.quoteId} icon={<FileTextIcon size={12} />} /></div>}
              {i.creditedInvoiceId && <div className="flex items-center gap-2 py-[5px]"><Ref object="invoice" id={i.creditedInvoiceId} icon={<InvoicesIcon size={12} />} /></div>}
            </Section>
          )}
          {lastPaid?.paidAt && (
            <Section title={t('ui.howTheyPay')} bordered={false}>
              <span className="text-[13.5px] leading-[1.55] text-slate-strong">{t('ui.lastPayment', { amount: m(lastPaid.amount), method: lastPaid.method ? t(`ui.methodName.${methodKind(lastPaid.method)}`) : lastPaid.provider, date: new Date(lastPaid.paidAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) })}</span>
            </Section>
          )}
        </aside>
      </div>
    </div>
  );
}
