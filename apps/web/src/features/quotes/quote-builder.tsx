'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  AccountsIcon, Banner, BundleIcon, CatalogueIcon, ChevronDownIcon, ConversationsIcon, DropdownMenu, EditIcon, ESignatureIcon, initials, Input, LineItemsIcon, LockIcon,
  MoreIcon, OpportunitiesIcon, PlusIcon, PreviewIcon, Skeleton, WarningIcon,
  Textarea
} from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useTitle } from '@/features/fields/titles';
import { useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';
import { Callout, DButton, FieldBox, IconTile, Kbd, plain, RecordRef, RING, StatusChip, type ChipTone } from './design';
import { QuoteDocument, type DocData } from './quote-document';
import { placeholderLink, QuoteMobile } from './quote-mobile';

type Quote = Row & {
  name: string; quoteNumber: string | null; status: string; version: number; currency: string; priceBookId: string | null; taxInclusive: boolean; applyWht: boolean;
  expiryDate: string | null; total: Money | null; maxDiscountPct: string | null; baseCurrency: string | null; fxRate: string | null; fxRateDate: string | null; publicToken: string | null;
  companyId?: string | null; contactId?: string | null; opportunityId?: string | null; ownerId?: string | null; createdById?: string | null; terms?: string | null; sentAt?: string | null; updatedAt?: string | null;
};
type SavedLine = { id: string; productId: string | null; parentLineId: string | null; description: string | null; quantity: string; unitPrice: Money | null; discountPct: string };
type Product = Row & { name: string; sku: string | null; kind?: string; family?: string | null; description?: string | null; listPrice?: Money | null };
type Draft = { key: string; productId: string; description: string; quantity: number; discountPct: number; unitPriceMinor: string | null };
type PricedLine = { description: string; quantity: string; unitPriceMinor: string; discountPct: string; netMinor: string; taxMinor: string; totalMinor: string; parentIndex: number | null; effectiveDiscountPct: number };
type Priced = {
  lines: PricedLine[];
  totals: { subtotalMinor: string; discountTotalMinor: string; taxTotalMinor: string; whtTotalMinor: string; totalMinor: string; amountDueMinor: string };
  maxDiscountPct: number;
};
type Settings = { discountThresholdPct: number | null };

let seq = 0;
const blank = (): Draft => ({ key: `n${seq++}`, productId: '', description: '', quantity: 1, discountPct: 0, unitPriceMinor: null });

/** Debounced value, so live pricing waits for typing to pause. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setV(value), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return v;
}

const STATUS_TONE: Record<string, ChipTone> = { DRAFT: 'stone', IN_REVIEW: 'clay', APPROVED: 'jade', SENT: 'sky', ACCEPTED: 'moss', REJECTED: 'rose', EXPIRED: 'stone' };
const CELL = 'flex items-center justify-end px-2.5 tabular-nums whitespace-nowrap';
const HEAD = 'flex h-[34px] items-center px-2.5 text-[11.5px] font-medium tracking-[0.06em] whitespace-nowrap text-slate';
const COLS = 'grid grid-cols-[minmax(0,1fr)_70px_140px_128px_84px_150px_28px]';
const INPUT = 'flex h-[30px] w-full items-center justify-end rounded-[6px] bg-transparent px-2 text-right tabular-nums shadow-[inset_0_0_0_1px_var(--k-divider)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)] disabled:text-ink';

function Ref({ object, id, icon, round }: { object: string; id?: string | null; icon: ReactNode; round?: boolean }) {
  const title = useTitle({ kind: 'record', object }, id);
  const label = title.data?.label;
  return label ? <RecordRef icon={icon} round={round}>{label}</RecordRef> : <span className="text-text-disabled">—</span>;
}
function Member({ id, fallback }: { id?: string | null; fallback?: string }) {
  const title = useTitle({ kind: 'member' }, id);
  const label = title.data?.label ?? fallback;
  return label ? <RecordRef round icon={<span className="text-[9px] font-bold">{initials(label)}</span>}>{label}</RecordRef> : <span className="text-text-disabled">—</span>;
}
function Contact({ id }: { id?: string | null }) {
  const title = useTitle({ kind: 'record', object: 'person' }, id);
  const label = title.data?.label;
  return label ? <RecordRef round icon={<span className="text-[9px] font-bold">{initials(label)}</span>}>{label}</RecordRef> : <span className="text-text-disabled">—</span>;
}

function useCurrencyLabel(code: string) {
  const locale = useLocale();
  return useMemo(() => {
    let name = code;
    let symbol = code;
    try {
      name = new Intl.DisplayNames(locale, { type: 'currency' }).of(code) ?? code;
      symbol = userNumberFormat(locale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? code;
    } catch { /* unknown code: show it as is */ }
    return { name, symbol };
  }, [locale, code]);
}

function ProductPicker({ products, bookLabel, onPick }: { products: Product[]; bookLabel: string | null; onPick: (p: Product) => void }) {
  const t = useTranslations('quotes.ui');
  const f = useFormat();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const hits = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return [];
    return products.filter((p) => p.name.toLowerCase().includes(n) || (p.sku ?? '').toLowerCase().includes(n)).slice(0, 6);
  }, [products, q]);
  const pick = (p: Product) => { onPick(p); setQ(''); setOpen(false); };
  const bold = (name: string) => {
    const n = q.trim();
    const i = name.toLowerCase().indexOf(n.toLowerCase());
    return i < 0 ? name : <>{name.slice(0, i)}<strong className="font-bold">{name.slice(i, i + n.length)}</strong>{name.slice(i + n.length)}</>;
  };
  return (
    <div className="relative flex h-12 items-center gap-2.5 border-b border-divider px-2.5">
      <label className={`flex h-[34px] w-[460px] max-w-full items-center gap-2 rounded-[8px] px-2.5 text-[14px] ${open ? 'shadow-[inset_0_0_0_1.5px_var(--k-jade)]' : RING}`}>
        <PlusIcon size={14} />
        <input
          aria-label={t('addProduct')}
          placeholder={t('addPlaceholder')}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); setAt(0); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(a + 1, hits.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter' && hits[at]) { e.preventDefault(); pick(hits[at]!); }
            else if (e.key === 'Escape') setOpen(false);
          }}
          className="min-w-0 flex-1 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled"
        />
        {bookLabel && <span className="text-[12px] whitespace-nowrap text-slate">{t('priceBookLine', { name: bookLabel })}</span>}
      </label>
      <span className="text-[12.5px] text-slate max-md:hidden">
        <Kbd>⌘⇧P</Kbd> {t('addHint')} · <Kbd>↑</Kbd> <Kbd>↓</Kbd> <Kbd>↵</Kbd>
      </span>
      {open && hits.length > 0 && (
        <div role="listbox" aria-label={t('catalogue')} className="absolute top-[46px] left-2.5 z-[3] flex w-[560px] max-w-[calc(100%-20px)] flex-col rounded-[8px] bg-surface p-1 shadow-[0_0_0_1px_var(--k-ring),0_12px_32px_rgb(11_15_23/0.10)]">
          {hits.map((p, i) => (
            <div
              key={p.id}
              role="option"
              aria-selected={i === at}
              onMouseDown={(e) => { e.preventDefault(); pick(p); }}
              onMouseEnter={() => setAt(i)}
              className={`grid h-10 cursor-pointer grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[6px] px-2 text-[13.5px] ${i === at ? 'bg-divider' : ''}`}
            >
              <IconTile>{p.kind === 'BUNDLE' ? <BundleIcon size={12} /> : <CatalogueIcon size={12} />}</IconTile>
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{bold(p.name)}</span>
                <span className="truncate text-[11.5px] text-slate">{p.sku && <span className="font-mono">{p.sku}</span>}{p.sku && p.family ? ' · ' : ''}{p.family}</span>
              </span>
              <span className="font-medium whitespace-nowrap tabular-nums">{p.listPrice ? f.money(p.listPrice) : ''}</span>
            </div>
          ))}
          <span className="mt-0.5 border-t border-divider px-2 pt-1.5 pb-1 text-[12px] text-slate">{bookLabel ? t('pickerFoot', { name: bookLabel }) : t('pickerFootPlain')}</span>
        </div>
      )}
    </div>
  );
}

function Crumbs({ label }: { label: string }) {
  const t = useTranslations('quotes');
  const tenant = getTenant();
  return (
    <nav aria-label={t('title')} className="flex items-center gap-2 text-[13.5px] whitespace-nowrap">
      <span className="text-slate-strong">{t('ui.sales')}</span><span aria-hidden className="text-text-disabled">/</span>
      <a href={`/${tenant}/quotes`} className="text-slate-strong">{t('title')}</a><span aria-hidden className="text-text-disabled">/</span>
      <span aria-current="page" className="font-medium text-ink">{label}</span>
    </nav>
  );
}

/** The paper copy: resolves account and contact names, then lays the document out. */
function Paper({ q, doc, money }: { q: Quote; doc: Omit<DocData, 'buyer'>; money: (m: string) => string }) {
  const company = useTitle({ kind: 'record', object: 'company' }, q.companyId);
  const person = useTitle({ kind: 'record', object: 'person' }, q.contactId);
  return <QuoteDocument data={{ ...doc, buyer: { name: company.data?.label ?? '', contact: person.data?.label ?? null } }} money={money} />;
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** Quote builder: lines are priced on the server as you type (nothing is stored until Save). Edit and Preview share one page. */
export function QuoteBuilder({ quoteId }: { quoteId: string }) {
  const t = useTranslations('quotes');
  const f = useFormat();
  const locale = useLocale();
  const { state } = useAuth();
  const tenant = getTenant();
  const search = useSearchParams();
  const quote = useCommerceGet<Quote>(`/records/quote/${quoteId}`);
  const saved = useCommerceGet<SavedLine[]>(`/quotes/${quoteId}/lines`);
  const settings = useCommerceGet<Settings>('/commerce/settings');
  const products = useRecords<Product>('product', { sort: 'name:asc', filter: { isActive: { eq: true } } });
  const [draft, setDraft] = useState<Draft[] | null>(null);
  const [terms, setTerms] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [view, setView] = useState<'edit' | 'preview' | 'pdf'>(search?.get('view') === 'pdf' ? 'pdf' : 'edit');
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const bookTitle = useTitle({ kind: 'record', object: 'priceBook' }, quote.data?.priceBookId);
  const currency = useCurrencyLabel(quote.data?.currency ?? 'NGN');
  const narrow = useNarrow();
  const companyTitle = useTitle({ kind: 'record', object: 'company' }, quote.data?.companyId);

  useEffect(() => {
    if (saved.data && draft === null) {
      setDraft(saved.data.filter((l) => !l.parentLineId).map((l) => ({ key: l.id, productId: l.productId ?? '', description: l.description ?? '', quantity: Number(l.quantity), discountPct: Number(l.discountPct), unitPriceMinor: null })));
    }
  }, [saved.data, draft]);
  useEffect(() => { if (quote.data && terms === null) setTerms(quote.data.terms ?? ''); }, [quote.data, terms]);

  const q = quote.data;
  const editable = q?.status === 'DRAFT';
  const payload = useMemo(
    () => ({ currency: q?.currency, priceBookId: q?.priceBookId, taxInclusive: q?.taxInclusive, applyWht: q?.applyWht, lines: (draft ?? []).filter((d) => d.productId || d.unitPriceMinor).map((d) => ({ productId: d.productId || null, description: d.description || undefined, quantity: d.quantity, discountPct: d.discountPct, unitPriceMinor: d.unitPriceMinor })) }),
    [q?.currency, q?.priceBookId, q?.taxInclusive, q?.applyWht, draft],
  );
  const debounced = useDebounced(payload, 300);
  const priced = useQuery({
    queryKey: qk(getTenant(), 'commerce', 'price', debounced),
    queryFn: async () => (await api.post<{ data: Priced }>('/quotes/price', debounced)).data,
    enabled: !!q && (editable || narrow) && debounced.lines.length > 0,
    placeholderData: (prev) => prev,
  });

  const save = useCommerceAction(
    async () => {
      await api.put(`/quotes/${quoteId}/lines`, payload);
      if ((terms ?? '') !== (q?.terms ?? '')) await api.patch(`/records/quote/${quoteId}`, { terms: terms ?? '' });
    },
    { success: t('saved'), onDone: () => setDraft(null) },
  );
  const submit = useCommerceAction(() => api.post<{ data: { status: string } }>(`/quotes/${quoteId}/submit`), { success: t('submitted') });
  const send = useCommerceAction(() => api.post<{ data: { publicPath: string } }>(`/quotes/${quoteId}/send`), { success: t('sent'), onDone: (r) => setLink(r.data.publicPath) });
  const revise = useCommerceAction(() => api.post<{ data: { id: string } }>(`/quotes/${quoteId}/revise`), { onDone: (r) => { window.location.assign(`/${getTenant()}/quotes/${r.data.id}`); } });
  const share = useCommerceAction(() => api.post<{ data: { publicPath: string } }>(`/quotes/${quoteId}/public-link`), { onDone: (r) => setLink(r.data.publicPath) });
  const toOrder = useCommerceAction(() => api.post<{ data: { id: string } }>(`/orders/from-quote/${quoteId}`), { success: t('orderCreated') });

  // The header's keyboard hints: save, submit, and flip between Edit and Preview.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    if (e.shiftKey && e.key.toLowerCase() === 'v') { e.preventDefault(); setView((v) => (v === 'edit' ? 'preview' : 'edit')); return; }
    if (!editable) return;
    if (e.key.toLowerCase() === 's') { e.preventDefault(); save.mutate(undefined); }
    else if (e.key === 'Enter') { e.preventDefault(); submit.mutate(undefined); }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  if (quote.isLoading || !q || draft === null) return <Skeleton className="m-6 h-64" />;
  const set = (key: string, patch: Partial<Draft>) => setDraft((all) => (all ?? []).map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const threshold = settings.data?.discountThresholdPct ?? null;
  const maxDisc = priced.data?.maxDiscountPct ?? Number(q.maxDiscountPct ?? 0);
  const needsApproval = threshold !== null ? maxDisc > threshold : false;
  const totals = priced.data?.totals;
  const productById = new Map((products.data ?? []).map((p) => [p.id, p]));
  // Priced lines come back in input order, with bundle children after their parent: top-level ones line up with the active drafts.
  const active = draft.filter((d) => d.productId || d.unitPriceMinor);
  const allPriced = priced.data?.lines ?? [];
  const mains = allPriced.map((l, i) => ({ l, i })).filter((x) => x.l.parentIndex === null);
  const childrenOf = (i: number) => allPriced.filter((l) => l.parentIndex === i);
  const money = (minor: string | undefined) => f.money({ amountMinor: minor ?? '0', currencyCode: q.currency });
  const gross = totals ? (BigInt(totals.subtotalMinor) + BigInt(totals.discountTotalMinor)).toString() : undefined;
  const taxRate = totals && BigInt(totals.subtotalMinor) > 0n ? Math.round((Number(totals.taxTotalMinor) / Number(totals.subtotalMinor)) * 1000) / 10 : 0;
  const lineRate = (l: PricedLine) => (Number(l.netMinor) > 0 ? Math.round((Number(l.taxMinor) / Number(l.netMinor)) * 1000) / 10 : 0);
  const me = state.me?.user as { name?: string; email?: string } | undefined;
  const workspace = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? '';
  const days = q.expiryDate ? Math.round((new Date(q.expiryDate).getTime() - Date.now()) / 86400000) : null;
  const validText = q.expiryDate ? `${userDateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(q.expiryDate))}${days !== null && days >= 0 ? ` · ${t('ui.days', { count: days })}` : ''}` : '—';
  const savedAt = q.updatedAt ? f.time(q.updatedAt) : null;
  const canSend = q.status === 'APPROVED' || (q.status === 'DRAFT' && !needsApproval);
  const bookLabel = bookTitle.data?.label ?? null;
  const previewing = view !== 'edit';

  const doc: Omit<DocData, 'buyer'> = {
    number: q.quoteNumber ?? t('draft'), version: q.version, date: f.date(q.sentAt ?? (q.createdAt as string | undefined) ?? new Date()), validUntil: q.expiryDate ? f.date(q.expiryDate) : null, currency: q.currency, terms: terms || null,
    seller: { name: workspace, person: me?.name ?? null, email: me?.email ?? null },
    lines: mains.map(({ l, i }, k) => {
      const p = productById.get(active[k]?.productId ?? '');
      const kids = childrenOf(i);
      return {
        name: l.description || p?.name || '', sku: p?.sku, sub: p?.description ?? null, quantity: String(Number(l.quantity)), unitMinor: l.unitPriceMinor, discountPct: Number(l.effectiveDiscountPct || l.discountPct || 0), totalMinor: l.totalMinor,
        includes: kids.length ? kids.map((c) => `${Number(c.quantity)} × ${c.description}`).join('; ') : undefined,
      };
    }),
    totals: { subtotal: gross ?? '0', discounts: totals && totals.discountTotalMinor !== '0' ? `-${totals.discountTotalMinor}` : '0', net: totals?.subtotalMinor ?? '0', tax: totals?.taxTotalMinor ?? '0', total: totals?.totalMinor ?? '0', taxLabel: t('ui.vat', { rate: String(taxRate) }) },
  };
  const docMoney = (m: string) => (m.startsWith('-') ? `−${money(m.slice(1))}` : money(m));

  const header = (
    <div className="sticky top-0 z-[2] flex min-h-14 flex-wrap items-center gap-2.5 border-b border-ring bg-surface px-6 py-2">
      <span className="flex flex-col">
        <span className="flex items-center gap-2">
          <span className="text-[17px] font-semibold">{q.quoteNumber ?? t('draft')}</span>
          <StatusChip tone={STATUS_TONE[q.status] ?? 'stone'}>{t(`status.${q.status}`)}</StatusChip>
          {editable && needsApproval && <StatusChip tone="clay">{t('ui.needsApproval')}</StatusChip>}
        </span>
        <span className="text-[12.5px] text-slate">{[t('ui.version', { version: q.version }), savedAt ? t('ui.saved', { time: savedAt }) : null, q.sentAt ? t('ui.sent', { date: f.date(q.sentAt, 'short') }) : null].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="flex-1" />
      <div role="tablist" aria-label={t('title')} className="inline-flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
        {([['edit', t('ui.edit'), <EditIcon key="e" size={14} />], ['preview', t('ui.preview'), <PreviewIcon key="p" size={14} />]] as const).map(([k, label, icon]) => {
          const on = k === 'edit' ? !previewing : previewing;
          return (
            <button key={k} type="button" role="tab" aria-selected={on} onClick={() => setView(k)} className={`inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[13px] ${on ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08)]' : 'font-medium text-slate-strong'}`}>
              {icon}{label}
            </button>
          );
        })}
      </div>
      <span className="h-[22px] w-px bg-divider" />
      {editable && <DButton variant="secondary" disabled={save.isPending} onClick={() => save.mutate(undefined)}>{t('actions.save')} · ⌘S</DButton>}
      {q.status === 'DRAFT' || q.status === 'APPROVED' ? (
        <span title={canSend ? undefined : t('ui.sendLocked')} className={`inline-flex h-9 items-stretch overflow-hidden rounded-[10px] ${RING}`}>
          <button type="button" disabled={!canSend || send.isPending} onClick={() => send.mutate(undefined)} className="inline-flex items-center gap-1.5 bg-surface pr-2.5 pl-3 text-[13.5px] font-medium text-ink disabled:text-text-disabled"><ConversationsIcon size={14} />{t('ui.send')}</button>
          <span className="w-px bg-divider" />
          <DropdownMenu
            align="end"
            trigger={<button type="button" disabled={!canSend} aria-label={t('ui.sendOptions')} className="flex w-[30px] items-center justify-center bg-surface text-slate-strong disabled:text-text-disabled"><ChevronDownIcon size={12} /></button>}
            items={[{ label: t('actions.link'), onSelect: () => share.mutate(undefined) }, ...(q.status === 'DRAFT' ? [{ label: t('actions.revise'), onSelect: () => revise.mutate(undefined) }] : [])]}
          />
        </span>
      ) : null}
      {q.status === 'DRAFT' && <DButton variant="secondary" disabled leftIcon={<ESignatureIcon size={14} />} title={t('ui.sendLocked')}>{t('ui.sendEsign')}</DButton>}
      {editable && <DButton variant="primary" disabled={submit.isPending} onClick={() => submit.mutate(undefined)}><span className="inline-flex items-center gap-2.5">{t('actions.submit')}<Kbd tone="onPrimary">⌘↵</Kbd></span></DButton>}
      {q.status !== 'DRAFT' && q.status !== 'ACCEPTED' && <DButton variant="secondary" onClick={() => revise.mutate(undefined)}>{t('actions.revise')}</DButton>}
      {q.status !== 'DRAFT' && q.status !== 'IN_REVIEW' && <DButton variant="secondary" onClick={() => share.mutate(undefined)}>{t('actions.link')}</DButton>}
      {q.status === 'ACCEPTED' && <DButton variant="primary" onClick={() => toOrder.mutate(undefined)}>{t('actions.toOrder')}</DButton>}
    </div>
  );

  const linkCard = link && (
    <div className="flex flex-col gap-2 rounded-[8px] p-3 text-sm shadow-[inset_0_0_0_1px_var(--k-ring)]">
      <span className="text-slate">{t('publicLink')}</span>
      <Input readOnly aria-label={t('publicLink')} value={`${window.location.origin}/api/v1${link}`} onFocus={(e) => e.currentTarget.select()} />
      <a className="font-semibold text-jade-text" href={`/api/v1${link}/pdf`}>{t('downloadPdf')}</a>
    </div>
  );

  const totalRows: [string, string, string, string][] = [
    ['gross', t('ui.subtotal'), gross ? money(gross) : q.total ? f.money(q.total) : '-', 'gross'],
    ...(totals && totals.discountTotalMinor !== '0' ? [['disc', t('ui.discounts'), `−${money(totals.discountTotalMinor)}`, 'discounts'] as [string, string, string, string]] : []),
    ['net', t('ui.net'), totals ? money(totals.subtotalMinor) : '-', 'subtotal'],
    ['tax', t('ui.vat', { rate: String(taxRate) }), totals ? money(totals.taxTotalMinor) : '-', 'tax'],
    ...(totals && totals.whtTotalMinor !== '0' ? [['wht', t('totals.wht'), money(totals.whtTotalMinor), 'wht'] as [string, string, string, string]] : []),
  ];
  const totalsBlock = (width: string) => (
    <div className={`ml-auto ${width}`}>
      {totalRows.map(([k, label, value, id]) => (
        <div key={k} className="flex items-baseline justify-between gap-4 py-[5px] text-[14px]"><span className="text-slate-strong">{label}</span><span className="font-medium whitespace-nowrap tabular-nums" data-testid={id}>{value}</span></div>
      ))}
      <div className="mt-1.5 flex items-baseline justify-between gap-4 border-t border-ink pt-2.5 pb-1 text-[20px]"><span className="font-semibold">{t('ui.totalIn', { currency: q.currency })}</span><span className="font-semibold whitespace-nowrap tabular-nums" data-testid="total">{totals ? money(totals.totalMinor) : q.total ? f.money(q.total) : '-'}</span></div>
      <div className="pt-0.5 text-right text-[12px] text-slate">{t('ui.allAmounts', { name: currency.name })}</div>
    </div>
  );

  const account = <Ref object="company" id={q.companyId} icon={<AccountsIcon size={12} />} />;
  const banners = (
    <>
      {q.fxRate && q.baseCurrency && q.baseCurrency !== q.currency && <Banner tone="info" className="mx-6 mt-3">{t('fxLocked', { rate: q.fxRate, from: q.currency, to: q.baseCurrency, date: q.fxRateDate ?? '' })}</Banner>}
      {q.status === 'IN_REVIEW' && <Banner tone="warning" className="mx-6 mt-3">{t('inReview')}</Banner>}
    </>
  );
  const crumbs = <BreadcrumbSlot><Crumbs label={q.quoteNumber ?? t('draft')} /></BreadcrumbSlot>;

  if (narrow && q.status !== 'DRAFT' && q.status !== 'IN_REVIEW') {
    const live = q.total ? f.money(q.total) : '';
    return (
      <QuoteMobile
        number={q.quoteNumber ?? t('draft')} version={q.version} status={q.status} tone={STATUS_TONE[q.status] ?? 'stone'} statusLabel={t(`status.${q.status}`)} account={companyTitle.data?.label ?? ''} contactId={q.contactId ?? null}
        total={live} currency={`${q.currency} · ${t('ui.includesVat')}`} validUntil={q.expiryDate ? f.date(q.expiryDate, 'short') : null} workspace={workspace} sending={send.isPending} link={link ? `${window.location.origin}/api/v1${link}` : null} signed={q.status === 'ACCEPTED'}
        rows={[{ label: t('ui.subtotal'), value: gross ? money(gross) : live }, ...(totals && totals.discountTotalMinor !== '0' ? [{ label: t('ui.discounts'), value: `−${money(totals.discountTotalMinor)}` }] : []), { label: t('ui.vat', { rate: String(taxRate) }), value: totals ? money(totals.taxTotalMinor) : '-' }]}
        lines={mains.map(({ l }, k) => ({ name: l.description || productById.get(active[k]?.productId ?? '')?.name || '', quantity: String(Number(l.quantity)), total: plain(l.totalMinor, locale) }))}
        onPdf={() => window.open(`/api/v1/quotes/${quoteId}/pdf`, '_blank', 'noopener')}
        onMore={() => share.mutate(undefined)}
        onSend={(channel, _sign, message) => {
          void send.mutateAsync(undefined).then((r) => {
            const url = `${window.location.origin}/api/v1${r.data.publicPath}`;
            const text = message.replace(placeholderLink(q.quoteNumber ?? ''), url);
            if (channel === 'whatsapp') window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
            else window.location.href = `mailto:?subject=${encodeURIComponent(q.quoteNumber ?? '')}&body=${encodeURIComponent(text)}`;
          });
        }}
      />
    );
  }

  if (view === 'pdf') {
    return (
      <div className="flex min-h-full flex-col bg-surface">
        {crumbs}
        {header}
        <div className="flex flex-1 justify-center overflow-x-auto bg-seg-track p-10 max-md:p-4">
          <div className="h-fit flex-none shadow-[0_1px_2px_rgb(11_15_23/0.08),0_0_0_1px_rgb(11_15_23/0.06)]"><Paper q={q} doc={doc} money={docMoney} /></div>
        </div>
      </div>
    );
  }

  if (view === 'preview') {
    return (
      <div className="flex min-h-full flex-col bg-surface">
        {crumbs}
        {header}
        {banners}
        <div className="grid flex-1 grid-cols-[minmax(0,1fr)_636px] bg-canvas max-xl:grid-cols-1">
          <div className="min-w-0 p-6">
            <div className="flex flex-col gap-4 rounded-[14px] bg-surface px-6 py-[22px] shadow-[0_0_0_1px_var(--k-ring)]">
              <div className="grid grid-cols-2 gap-3">
                <FieldBox label={t('ui.account')}>{account}</FieldBox>
                <FieldBox label={t('ui.currency')}><strong className="font-semibold">{q.currency}</strong> · {currency.name.toLowerCase()} ({currency.symbol})</FieldBox>
              </div>
              <div>
                <div className="grid grid-cols-[minmax(0,1fr)_50px_140px] gap-2.5 border-b border-ring pb-1.5 text-[11.5px] font-medium tracking-[0.06em] text-slate"><span>{t('ui.col.product').toUpperCase()}</span><span className="text-right">{t('ui.col.qty').toUpperCase()}</span><span className="text-right">{t('ui.col.lineTotal', { symbol: currency.symbol }).toUpperCase()}</span></div>
                {mains.map(({ l }, k) => {
                  const d = active[k];
                  const p = productById.get(d?.productId ?? '');
                  return (
                    <div key={d?.key ?? k} className="grid min-h-10 grid-cols-[minmax(0,1fr)_50px_140px] items-center gap-2.5 border-b border-divider text-[13.5px]">
                      <span className="flex min-w-0 items-center gap-2"><IconTile size={18}>{p?.kind === 'BUNDLE' ? <BundleIcon size={10} /> : <CatalogueIcon size={10} />}</IconTile><span className="truncate">{l.description || p?.name}</span>{l.effectiveDiscountPct > 0 && <span className="flex-none text-[12px] font-semibold text-champagne-text">−{Number(l.effectiveDiscountPct)}%</span>}</span>
                      <span className="text-right tabular-nums">{Number(l.quantity)}</span>
                      <span className="text-right font-semibold tabular-nums">{plain(l.totalMinor, locale)}</span>
                    </div>
                  );
                })}
              </div>
              {totalsBlock('w-[340px]')}
              {needsApproval && <Callout className="rounded-r-[8px] px-3 py-2.5"><strong className="font-semibold">{t('ui.needsApproval')}</strong> {t('ui.previewApproval', { pct: String(Math.round(maxDisc)) })}</Callout>}
              <span className="text-[12.5px] text-slate">{t('ui.previewHint')} <Kbd>⌘⇧V</Kbd> {t('ui.previewHint2')}</span>
              {linkCard}
            </div>
          </div>
          <div className="border-l border-ring p-6 max-xl:border-l-0">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-[12.5px] text-slate-strong"><PreviewIcon size={14} />{t('ui.fileLine', { name: `${q.quoteNumber ?? ''}-v${q.version}.pdf` })}<span className="flex-1" /><a className="font-semibold text-jade" href={`/api/v1/quotes/${quoteId}/pdf`}>{t('ui.download')}</a></div>
              <div className="h-[831px] w-[588px] max-w-full overflow-hidden shadow-[0_1px_2px_rgb(11_15_23/0.08),0_0_0_1px_var(--k-ring)]">
                <div style={{ transform: 'scale(0.74)', transformOrigin: 'top left' } as CSSProperties}><Paper q={q} doc={doc} money={docMoney} /></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-surface">
      {crumbs}
      {header}
      {banners}
      <div className="flex-1 bg-canvas px-6 pt-6 pb-10 max-sm:px-3">
        <div className="mx-auto flex max-w-[1060px] flex-col gap-[22px] rounded-[14px] bg-surface px-8 pt-7 pb-8 shadow-[0_0_0_1px_var(--k-ring)] max-sm:px-4">
          <div className="grid grid-cols-4 gap-x-4 gap-y-3.5 max-lg:grid-cols-2 max-sm:grid-cols-1">
            <FieldBox label={t('ui.account')}>{account}</FieldBox>
            <FieldBox label={t('ui.contact')}><Contact id={q.contactId} /></FieldBox>
            <FieldBox label={t('ui.opportunity')}><Ref object="opportunity" id={q.opportunityId} icon={<OpportunitiesIcon size={12} />} /></FieldBox>
            <FieldBox label={t('ui.preparedBy')}><Member id={q.ownerId ?? q.createdById} fallback={me?.name} /></FieldBox>
            <FieldBox label={t('ui.currency')}><strong className="font-semibold">{q.currency}</strong> · {currency.name} ({currency.symbol}){q.fxRate && <LockIcon size={12} />}</FieldBox>
            <FieldBox label={t('ui.priceBook')}>{bookLabel ?? <span className="text-text-disabled">—</span>}<ChevronDownIcon size={12} /></FieldBox>
            <FieldBox label={t('ui.validUntil')}>{validText}</FieldBox>
            <FieldBox label={t('ui.paymentTerms')}><span className="text-text-disabled">—</span></FieldBox>
          </div>

          <div role="table" aria-label={t('ui.lineItems')} className="rounded-[10px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <div role="row" className={`${COLS} rounded-t-[10px] border-b border-ring bg-surface-sunken max-md:hidden`}>
              <span className={HEAD}>{t('ui.col.product').toUpperCase()}</span>
              {([['qty', t('ui.col.qty')], ['unit', t('ui.col.unitPrice', { symbol: currency.symbol })], ['disc', t('ui.col.discount')], ['tax', t('ui.col.tax')], ['total', t('ui.col.lineTotal', { symbol: currency.symbol })]] as const).map(([k, label]) => (
                <span key={k} className={`${HEAD} justify-end`}>{label.toUpperCase()}</span>
              ))}
              <span />
            </div>
            {draft.map((d) => {
              const at = active.indexOf(d);
              const row = at >= 0 ? mains[at] : undefined;
              const p = productById.get(d.productId);
              const isBundle = p?.kind === 'BUNDLE';
              const kids = row ? childrenOf(row.i) : [];
              const over = threshold !== null && d.discountPct > threshold;
              const hide = row ? collapsed.has(row.i) : false;
              return (
                <Fragment key={d.key}>
                  <div role="row" className={`${COLS} items-center border-b border-divider text-[14px] max-md:grid-cols-[minmax(0,1fr)_60px_110px_28px]`}>
                    <span className="flex min-w-0 flex-col gap-0.5 px-2.5 py-2">
                      <span className="flex min-w-0 items-center gap-2">
                        {isBundle && row ? (
                          <button type="button" aria-expanded={!hide} aria-label={t(hide ? 'ui.expandBundle' : 'ui.collapseBundle')} onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(row.i)) n.delete(row.i); else n.add(row.i); return n; })} className="inline-flex size-[18px] items-center justify-center text-slate"><ChevronDownIcon size={12} className={hide ? '-rotate-90' : ''} /></button>
                        ) : <span className="text-text-disabled"><LineItemsIcon size={14} /></span>}
                        <span className={`inline-flex h-6 items-center gap-1.5 rounded-[6px] pr-2 pl-1 text-[13.5px] font-medium whitespace-nowrap ${RING}`}>
                          <IconTile size={18}>{isBundle ? <BundleIcon size={10} /> : <CatalogueIcon size={10} />}</IconTile>
                          {p?.name ?? (d.description || t('line.pickProduct'))}
                        </span>
                        {p?.sku && <span className="font-mono text-[11.5px] text-slate">{p.sku}</span>}
                      </span>
                      {(p?.description || (isBundle && kids.length > 0)) && <span className="pl-[22px] text-[12.5px] text-slate">{isBundle && kids.length ? t('ui.bundleItems', { count: kids.length }) : p?.description}</span>}
                    </span>
                    <span className="px-1.5"><input aria-label={t('line.quantity')} className={INPUT} disabled={!editable} inputMode="decimal" value={d.quantity} onChange={(e) => set(d.key, { quantity: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })} /></span>
                    <span className="px-1.5 max-md:hidden"><span className={`${INPUT} cursor-default`}>{row ? plain(row.l.unitPriceMinor, locale) : ''}</span></span>
                    <span className="flex items-center gap-1.5 px-1.5 max-md:hidden">
                      <span aria-hidden className={`inline-flex overflow-hidden rounded text-[11px] ${RING}`}><span className="bg-divider px-1 py-px font-semibold text-ink">%</span><span className="px-1 py-px text-slate">{currency.symbol}</span></span>
                      <input aria-label={t('line.discount')} className={`${INPUT} ${over ? '!bg-champagne-tint !shadow-[inset_0_0_0_1.5px_var(--k-champagne)]' : ''}`} disabled={!editable} inputMode="decimal" value={`${d.discountPct}%`} onChange={(e) => set(d.key, { discountPct: Math.min(100, Number(e.target.value.replace(/[^\d.]/g, '')) || 0) })} />
                    </span>
                    <span className={`${CELL} text-slate-strong max-md:hidden`}>{row ? `${lineRate(row.l)}%` : ''}</span>
                    <span className={`${CELL} font-semibold`} data-testid="line-total">{row ? plain(row.l.totalMinor, locale) : ''}</span>
                    {editable ? (
                      <DropdownMenu align="end" trigger={<button type="button" aria-label={t('ui.lineActions')} className="flex size-6 items-center justify-center text-slate"><MoreIcon size={14} /></button>} items={[{ label: t('line.remove'), onSelect: () => setDraft((all) => (all ?? []).filter((x) => x.key !== d.key)) }]} />
                    ) : <span />}
                  </div>
                  {!hide && kids.map((c, ci) => (
                    <div key={ci} role="row" className={`${COLS} min-h-8 items-center border-b border-divider bg-surface-sunken text-[13px] text-slate-strong max-md:hidden`}>
                      <span className="flex items-center gap-2 pr-2.5 pl-12"><span className="text-text-disabled">└</span>{c.description}</span>
                      <span className={CELL}>{Number(c.quantity)}</span>
                      <span className={CELL}>{plain(c.unitPriceMinor, locale)}</span>
                      <span /><span />
                      <span className={`${CELL} text-slate`}>{plain(c.totalMinor, locale)}</span>
                      <span />
                    </div>
                  ))}
                  {editable && over && row && (
                    <Callout className="flex items-center gap-2.5 border-b border-divider px-3 py-2">
                      <span className="text-champagne-text"><WarningIcon size={14} /></span>
                      <span><strong className="font-semibold">{t('ui.discountAbove', { pct: String(threshold) })}</strong> <span className="text-slate-strong">{t('ui.discountLine', { pct: String(d.discountPct), amount: money(String(Math.round(Number(row.l.unitPriceMinor) * Number(row.l.quantity) - Number(row.l.netMinor)))) })}</span></span>
                    </Callout>
                  )}
                </Fragment>
              );
            })}
            {editable && <ProductPicker products={products.data ?? []} bookLabel={bookLabel} onPick={(p) => setDraft((all) => [...(all ?? []), { ...blank(), productId: p.id }])} />}
            <div className="h-1.5" />
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-8 max-md:grid-cols-1">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="quote-note" className="text-[12px] font-medium text-slate">{t('ui.note')}</label>
              <Textarea id="quote-note" disabled={!editable} value={terms ?? ''} onChange={(e) => setTerms(e.target.value)} className={`min-h-[88px] resize-y rounded-[8px] bg-transparent px-3 py-2.5 text-[14px] leading-[1.55] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)] ${RING}`} />
              <span className="text-[12px] text-slate">{t('ui.noteHint')}</span>
            </div>
            {totalsBlock('w-[380px] max-md:w-full')}
          </div>
          {editable && needsApproval && <p className="text-[13px] text-slate">{t('discountNote', { pct: String(Math.round(maxDisc * 100) / 100) })}</p>}
          {linkCard}
        </div>
      </div>
    </div>
  );
}
