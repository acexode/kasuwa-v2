'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Card, Checkbox, EmptyState, Skeleton, Tag } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import type { WidgetProps } from '@/features/layouts/types';
import { sales, type HierarchyNode } from './api';
import { buildOrgTree, type OrgNode } from './org-tree';
import { RottingBadge } from './rotting-badge';
import { formatTotals } from './totals';

const INFLUENCE_COLOR: Record<string, 'red' | 'amber' | 'gray'> = { HIGH: 'red', MEDIUM: 'amber', LOW: 'gray' };

/** 360 summary for an account or contact: open deals, last contact, tickets and consent (the last two arrive through ports). */
export function SummaryWidget({ object, recordId }: WidgetProps) {
  const t = useTranslations('sales.summary');
  const locale = useLocale();
  const kind = object === 'company' ? 'accounts' : 'contacts';
  const q = useQuery({ queryKey: qk(getTenant(), 'sales', 'summary', kind, recordId), queryFn: () => sales.summary(kind, recordId) });
  if (q.isLoading) return <Skeleton className="h-24" />;
  if (!q.data) return <EmptyState title={t('unavailable')} />;
  const s = q.data;
  return (
    <div className="flex flex-col gap-3" data-testid="sales-summary">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t('openDeals')} value={String(s.openDeals.count)} hint={formatTotals(s.openDeals.amount, locale)} />
        <Stat label={t('lastContact')} value={s.lastContact ? formatDateTime(s.lastContact.at, { locale }) : t('never')} />
        <Stat label={t('openTickets')} value={s.openTickets.configured ? String(s.openTickets.count ?? 0) : t('notConnected')} />
        <Stat
          label={t('consent')}
          value={!s.consent.configured ? t('notConnected') : Object.entries(s.consent.channels ?? {}).filter(([, ok]) => ok).map(([c]) => c).join(', ') || t('noConsent')}
        />
      </dl>
      {s.openDeals.items.length > 0 && (
        <ul className="flex flex-col gap-1">
          {s.openDeals.items.map((d) => (
            <li key={d.id} className="flex items-center gap-2 text-sm">
              <a className="font-medium hover:underline" href={`/${getTenant()}/objects/opportunity/${d.id}`}>{d.name}</a>
              <Tag color="blue">{d.stage}</Tag>
              {d.isRotting && <RottingBadge />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-2">
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="text-md font-semibold">{value}</dd>
      {hint && hint !== '–' ? <dd className="text-xs text-fg-muted">{hint}</dd> : null}
    </Card>
  );
}

function HierarchyRow({ node, currentId, locale }: { node: HierarchyNode; currentId: string; locale: string }) {
  const t = useTranslations('sales.hierarchy');
  const here = node.id === currentId;
  return (
    <li>
      <div className={`flex flex-wrap items-center gap-2 rounded px-2 py-1 ${here ? 'bg-surface-muted font-semibold' : ''}`} aria-current={here ? 'true' : undefined}>
        <a className="hover:underline" href={`/${getTenant()}/objects/company/${node.id}`}>{node.name}</a>
        {node.accountType === 'B2C' && <Tag color="green">B2C</Tag>}
        <span className="ml-auto text-xs text-fg-muted">
          {t('rollup', { accounts: node.rollup.accounts, contacts: node.rollup.contacts, deals: node.rollup.openDeals, amount: formatTotals(node.rollup.openAmount, locale) })}
        </span>
      </div>
      {node.children.length > 0 && (
        <ul className="ml-4 border-l border-border pl-2">
          {node.children.map((c) => <HierarchyRow key={c.id} node={c} currentId={currentId} locale={locale} />)}
        </ul>
      )}
    </li>
  );
}

/** Account hierarchy viewer: the whole tree from the root, the current account highlighted, rollups up the tree. */
export function HierarchyWidget({ recordId }: WidgetProps) {
  const t = useTranslations('sales.hierarchy');
  const locale = useLocale();
  const q = useQuery({ queryKey: qk(getTenant(), 'sales', 'hierarchy', recordId), queryFn: () => sales.hierarchy(recordId) });
  if (q.isLoading) return <Skeleton className="h-24" />;
  if (!q.data) return <EmptyState title={t('empty')} />;
  if (!q.data.tree.children.length && !q.data.ancestors.length) return <p className="text-sm text-fg-muted">{t('standalone')}</p>;
  return <ul data-testid="account-hierarchy"><HierarchyRow node={q.data.tree} currentId={recordId} locale={locale} /></ul>;
}

function OrgRow({ node }: { node: OrgNode }) {
  const t = useTranslations('sales.orgChart');
  return (
    <li>
      <div className="flex flex-wrap items-center gap-2 rounded px-2 py-1">
        <a className="font-medium hover:underline" href={`/${getTenant()}/objects/person/${node.personId}`}>{node.name || t('unnamed')}</a>
        {node.isPrimary && <Tag color="blue">{t('primary')}</Tag>}
        {node.influence && <Tag color={INFLUENCE_COLOR[node.influence] ?? 'gray'}>{t(`influence.${node.influence}`)}</Tag>}
        <span className="text-xs text-fg-muted">{[node.jobTitle, ...node.roles.map((r) => r.role)].filter(Boolean).join(' · ')}</span>
      </div>
      {node.reports.length > 0 && <ul className="ml-4 border-l border-border pl-2">{node.reports.map((r) => <OrgRow key={r.personId} node={r} />)}</ul>}
    </li>
  );
}

/** Relationship map / org chart for an account or an opportunity (contacts, roles, influence, who reports to whom). */
export function OrgChartWidget({ object, recordId }: WidgetProps) {
  const t = useTranslations('sales.orgChart');
  const kind = object === 'company' ? 'accounts' : 'opportunities';
  const q = useQuery({ queryKey: qk(getTenant(), 'sales', 'org', kind, recordId), queryFn: () => sales.relationshipMap(kind, recordId) });
  if (q.isLoading) return <Skeleton className="h-24" />;
  const roots = q.data ? buildOrgTree(q.data) : [];
  if (!roots.length) return <EmptyState title={t('empty')} />;
  return <ul data-testid="org-chart">{roots.map((r) => <OrgRow key={r.personId} node={r} />)}</ul>;
}

/** Guided selling: the current stage's checklist and tips on the opportunity page. */
export function GuidedSellingWidget({ recordId }: WidgetProps) {
  const t = useTranslations('sales.guidance');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'sales', 'guidance', recordId);
  const q = useQuery({ queryKey: key, queryFn: () => sales.guidance(recordId) });
  const tick = useMutation({
    mutationFn: ({ item, done }: { item: string; done: boolean }) => sales.tick(recordId, item, done),
    onSuccess: (g) => qc.setQueryData(key, g),
    onError: (e) => notify.error(e),
  });
  if (q.isLoading) return <Skeleton className="h-24" />;
  if (!q.data) return null;
  const g = q.data;
  if (!g.checklist.length && !g.tips) return <p className="text-sm text-fg-muted">{t('none')}</p>;
  return (
    <div className="flex flex-col gap-2" data-testid="guided-selling">
      <p className="text-sm font-medium">{t('progress', { done: g.progress.done, total: g.progress.total, stage: g.stageName ?? g.stage })}</p>
      <ul className="flex flex-col gap-1">
        {g.checklist.map((c) => (
          <li key={c.id} className="flex items-center gap-2 text-sm">
            <Checkbox checked={c.done} aria-label={c.label} onCheckedChange={(v) => tick.mutate({ item: c.id, done: v === true })} />
            <span className={c.done ? 'text-fg-muted line-through' : ''}>{c.label}</span>
          </li>
        ))}
      </ul>
      {g.tips && <p className="rounded bg-surface-muted p-2 text-sm">{g.tips}</p>}
    </div>
  );
}
