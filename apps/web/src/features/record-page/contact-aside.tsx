'use client';

import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { InvoicesIcon, OpportunitiesIcon, TicketsIcon, cn } from '@kasuwa/ui';
import { useMembers } from '@/features/activities/api';
import { encodeFilter } from '@/features/views/model';
import { useObjectMeta } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useFormat } from '@/lib/preferences';
import { AiSummaryCard } from './ai-summary-card';
import { useLabFlag } from '@/features/settings/lab/use-lab-flag';
import { ConsentHistoryCard } from './consent-history-card';
import { ContactMarketingCard } from './contact-marketing-card';
import { slaLeft } from './contact-feed';
import { usePersonPayments } from './contact360-api';
import { NextActionCard } from './next-action-card';

type Row = { id: string; [k: string]: unknown };
type Money = { amountMinor: string; currencyCode: string } | null;

const CLOSED_DEAL = new Set(['WON', 'LOST']);
const CLOSED_TICKET = new Set(['solved', 'closed']);
const OPEN_INVOICE = new Set(['ISSUED', 'PARTIALLY_PAID', 'OVERDUE']);
const SHOWN = 5;

/** The contact's records of one object. The page filters them (open deals, open tickets) so the count is the one the card shows. */
function useRelated(object: string, field: string, personId: string, sort: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'contact360', 'related', object, personId),
    staleTime: 30_000,
    retry: (n, e) => !(e && typeof e === 'object' && 'status' in e && [401, 403, 404].includes((e as { status: number }).status)) && n < 1,
    queryFn: async () => (await api.post<{ data: Row[] }>(`/records/${object}/query`, { filter: { [field]: { eq: personId } }, sort, limit: 50 })).data,
  });
}

const optionLabel = (fields: FieldMetadata[] | undefined, apiName: string, value: unknown): string => {
  const o = (fields?.find((f) => f.apiName === apiName)?.options as { value: string; label: string }[] | null | undefined)?.find((x) => x.value === value);
  return o?.label ?? (typeof value === 'string' ? value : '');
};

/** Pure: the open deals of a list, soonest close date first. */
export const openDeals = (rows: Row[]): Row[] => rows.filter((r) => !CLOSED_DEAL.has(String(r.stage))).sort((a, b) => String(a.closeDate ?? '9999').localeCompare(String(b.closeDate ?? '9999')));
/** Pure: tickets that are not solved or closed, tightest deadline first. */
export const openTickets = (rows: Row[]): Row[] => rows.filter((r) => !CLOSED_TICKET.has(String(r.status))).sort((a, b) => String(a.resolutionDueAt ?? '9999').localeCompare(String(b.resolutionDueAt ?? '9999')));

/** A relation block: heading with its count and "View all", then rows. */
function Block({ icon: Icon, title, count, href, children }: { icon: typeof InvoicesIcon; title: string; count: number; href: string; children: ReactNode }) {
  const t = useTranslations('contact360.aside');
  return (
    <section aria-label={title} className="flex flex-col gap-1 border-t border-divider py-3" data-testid={`block-${title}`}>
      <div className="flex items-center gap-2 text-[14px] font-semibold">
        <Icon size={16} strokeWidth={1.9} aria-hidden className="text-slate-strong" />
        {title}
        <span className="font-medium tabular-nums text-slate">{count}</span>
        <span className="flex-1" />
        <Link href={href} className="text-[13px] font-normal text-jade-link no-underline hover:underline">{t('viewAll')}</Link>
      </div>
      {children}
    </section>
  );
}

function Line({ href, title, sub, right }: { href: string; title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-2 text-[13px]">
      <span className="flex min-w-0 flex-1 flex-col">
        <Link href={href} className="truncate font-medium text-ink no-underline hover:underline">{title}</Link>
        {sub && <span className="text-[12px] text-slate">{sub}</span>}
      </span>
      {right && <span className="flex flex-none flex-col items-end gap-0.5">{right}</span>}
    </div>
  );
}

const chip = (tone: 'amber' | 'red') => cn('inline-flex h-6 flex-none items-center rounded-full px-2 text-[12px] font-semibold tabular-nums', tone === 'red' ? 'bg-status-critical-tint text-status-critical-text' : 'bg-champagne-tint text-champagne-text');

export type ContactAsideProps = { personId: string; name: string };

/**
 * The right column of the contact page, in the designed order: AI summary, next best action, then deals, tickets and invoices
 * (each with "View all"), then the consent history. A relation with nothing in it stays out until "Show empty sections".
 */
export function ContactAside({ personId, name }: ContactAsideProps) {
  const t = useTranslations('contact360.aside');
  const locale = useLocale();
  const fmt = useFormat();
  const { tenant } = useParams<{ tenant: string }>();
  const [showEmpty, setShowEmpty] = useState(false);
  const deals = useRelated('opportunity', 'pointOfContactId', personId, 'closeDate:asc');
  const tickets = useRelated('ticket', 'contactId', personId, 'createdAt:desc');
  const invoices = useRelated('invoice', 'contactId', personId, 'createdAt:desc');
  const dealMeta = useObjectMeta('opportunity');
  const ticketMeta = useObjectMeta('ticket');
  const members = useMembers();
  const payments = usePersonPayments(personId);
  const summariesOn = useLabFlag('ai-record-summaries');
  const href = (object: string, field: string) => `/${tenant}/objects/${object}?filter=${encodeFilter({ [field]: { eq: personId } } as never) ?? ''}`;
  const day = (d: unknown) => (typeof d === 'string' && d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: d.length === 10 ? 'UTC' : fmt.timeZone }) : '');

  const dealRows = openDeals(deals.data ?? []);
  const ticketRows = openTickets(tickets.data ?? []);
  const invoiceRows = (invoices.data ?? []).filter((i) => String(i.status) !== 'VOID');
  const paidAt = new Map((payments.data ?? []).filter((p) => p.invoiceNumber).map((p) => [p.invoiceNumber!, p.paidAt]));
  const memberName = (id: unknown) => members.data?.find((m) => m.id === id)?.name ?? '';
  const empty = [dealRows, ticketRows, invoiceRows].filter((r, i) => ![deals, tickets, invoices][i]!.isPending && r.length === 0).length;
  const none = <p className="m-0 py-1 text-[13px] text-slate">{t('none')}</p>;
  const visible = (loaded: boolean, n: number) => loaded && (n > 0 || showEmpty);

  return (
    <div className="flex flex-col gap-4" data-testid="contact-aside">
      {summariesOn && <AiSummaryCard object="person" id={personId} />}
      <NextActionCard personId={personId} name={name} />
      <div className="flex flex-col">
        {visible(!!deals.data, dealRows.length) && (
          <Block icon={OpportunitiesIcon} title={dealMeta.data?.labelPlural ?? t('deals')} count={dealRows.length} href={href('opportunity', 'pointOfContactId')}>
            {dealRows.length === 0 ? none : dealRows.slice(0, SHOWN).map((d) => (
              <Line
                key={d.id} href={`/${tenant}/objects/opportunity/${d.id}`} title={String(d.name ?? '')}
                sub={[optionLabel(dealMeta.data?.fields as FieldMetadata[], 'stage', d.stage), d.closeDate ? t('closes', { date: day(d.closeDate) }) : ''].filter(Boolean).join(' · ')}
                right={d.amount ? <span className="font-semibold tabular-nums">{fmt.money(d.amount as NonNullable<Money>).replace(/[.,]00(?!\d)/, '')}</span> : undefined}
              />
            ))}
          </Block>
        )}
        {visible(!!tickets.data, ticketRows.length) && (
          <Block icon={TicketsIcon} title={ticketMeta.data?.labelPlural ?? t('tickets')} count={ticketRows.length} href={href('ticket', 'contactId')}>
            {ticketRows.length === 0 ? none : ticketRows.slice(0, SHOWN).map((k) => {
              const sla = slaLeft((k.resolutionDueAt ?? k.firstResponseDueAt) as string | null);
              const who = memberName(k.assigneeId);
              return (
                <Line
                  key={k.id} href={`/${tenant}/objects/ticket/${k.id}`} title={`TK-${String(k.number ?? '')} · ${String(k.subject ?? '')}`}
                  sub={[optionLabel(ticketMeta.data?.fields as FieldMetadata[], 'status', k.status), who].filter(Boolean).join(' · ')}
                  right={sla ? <span className={chip(sla.overdue ? 'red' : 'amber')}>{sla.overdue ? t('overdueBy', { time: sla.label }) : t('left', { time: sla.label })}</span> : undefined}
                />
              );
            })}
          </Block>
        )}
        {visible(!!invoices.data, invoiceRows.length) && (
          <Block icon={InvoicesIcon} title={t('invoices')} count={invoiceRows.length} href={href('invoice', 'contactId')}>
            {invoiceRows.length === 0 ? none : invoiceRows.slice(0, SHOWN).map((i) => {
              const status = String(i.status);
              const unpaid = OPEN_INVOICE.has(status);
              const paid = paidAt.get(String(i.invoiceNumber ?? ''));
              const late = unpaid && typeof i.dueDate === 'string' && Date.parse(`${i.dueDate}T23:59:59Z`) < Date.now();
              const sub = status === 'PAID' ? (paid ? t('paidOn', { date: day(paid) }) : t('paid')) : unpaid ? (i.dueDate ? t(late ? 'overdueSince' : 'due', { date: day(i.dueDate) }) : '') : status === 'DRAFT' ? t('draft') : '';
              const amount = (unpaid ? i.balanceDue ?? i.total : i.total) as Money;
              return <Line key={i.id} href={`/${tenant}/objects/invoice/${i.id}`} title={String(i.invoiceNumber ?? t('draft'))} sub={sub} right={amount ? <span className={cn('font-semibold tabular-nums', late && 'text-status-critical-text')}>{fmt.money(amount)}</span> : undefined} />;
            })}
          </Block>
        )}
        {empty > 0 && (
          <button type="button" aria-pressed={showEmpty} onClick={() => setShowEmpty((s) => !s)} className="w-fit border-t border-divider pt-3 text-[13px] font-medium text-jade-link hover:underline">{showEmpty ? t('hideEmpty') : t('showEmpty')}</button>
        )}
      </div>
      <div className="border-t border-divider pt-3"><ConsentHistoryCard personId={personId} name={name} /></div>
      <div className="border-t border-divider pt-3"><ContactMarketingCard personId={personId} /></div>
    </div>
  );
}
