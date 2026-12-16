'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { AccountsIcon, BoardIcon, Breadcrumb, Button, ChevronDownIcon, Dialog, DropdownMenu, EmptyState, Field, IconButton, initials, MoreIcon, PlusIcon, Select, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, Money, RecordRow } from '@/lib/contracts';
import { formatMoney } from '@/lib/format';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot, PageTitle } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { openSidePanel } from '@/shell/registry/side-panels';
import { useTitle } from '@/features/fields/titles';
import { useObjectMeta } from '@/features/objects/use-object';
import { sales, type BoardStage } from './api';
import { compactMoney, compactTotals, formatTotals, moveTargets, needsReason, sumTotals } from './totals';

type Deal = RecordRow & { name?: string; stage?: string; amount?: Money | null; probability?: number | null; isRotting?: boolean; rottingSince?: string | null; closeDate?: string | null; companyId?: string | null; ownerId?: string | null };

/** Stage chip tones follow the design's order (stone, sky, iris, clay) and repeat for longer pipelines. */
const STAGE_TAGS = ['stone', 'sky', 'iris', 'clay'] as const;
const RULES = ['border-funnel-1', 'border-funnel-2', 'border-funnel-3', 'border-funnel-4'];
const CHIP: Record<string, string> = {
  stone: 'bg-tag-stone text-tag-stone-fg', sky: 'bg-tag-sky text-tag-sky-fg', iris: 'bg-tag-iris text-tag-iris-fg', clay: 'bg-tag-clay text-tag-clay-fg', moss: 'bg-tag-moss text-tag-moss-fg',
};
const DOT: Record<string, string> = { stone: 'bg-tag-stone-dot', sky: 'bg-tag-sky-dot', iris: 'bg-tag-iris-dot', clay: 'bg-tag-clay-dot', moss: 'bg-tag-moss-dot' };

function StageChip({ tone, children }: { tone: string; children: string }) {
  return (
    <span className={`inline-flex h-[22px] items-center gap-[5px] rounded-[3px] px-[7px] text-[12.5px] font-semibold whitespace-nowrap ${CHIP[tone]}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${DOT[tone]}`} />
      {children}
    </span>
  );
}

function CompanyLine({ id }: { id: string }) {
  const title = useTitle({ kind: 'record', object: 'company' }, id);
  if (!title.data) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-strong">
      <span aria-hidden className="flex size-5 flex-none items-center justify-center rounded-[5px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><AccountsIcon size={12} /></span>
      {title.data.label}
    </span>
  );
}

function OwnerDot({ id }: { id: unknown }) {
  const title = useTitle({ kind: 'member' }, id);
  if (!title.data) return null;
  return (
    <span className="ml-auto inline-flex size-5 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[9px] font-bold text-slate-strong" title={title.data.label}>{initials(title.data.label)}</span>
  );
}

type CardProps = { deal: Deal; stage: BoardStage; stages: BoardStage[]; locale: string; tenant: string | null; onMove: (d: Deal, s: BoardStage) => void; onDrag: (id: string | null) => void };

function DealCard({ deal: d, stage, stages, locale, tenant, onMove, onDrag }: CardProps) {
  const t = useTranslations('sales');
  const overdue = !!d.closeDate && stage.type === 'OPEN' && new Date(String(d.closeDate)) < new Date(new Date().toDateString());
  const note = overdue ? 'critical' : d.isRotting ? 'warn' : null;
  const closeLabel = d.closeDate ? userDateTimeFormat(locale, { day: '2-digit', month: 'short' }).format(new Date(String(d.closeDate))) : null;
  return (
    <li
      draggable
      data-testid={`deal-${d.id}`}
      onDragStart={() => onDrag(d.id)}
      onDragEnd={() => onDrag(null)}
      className={`group relative flex flex-col gap-1.5 rounded-sm border border-divider bg-surface px-3 py-2.5 ${note === 'critical' ? 'shadow-[inset_2px_0_0_var(--k-status-critical)]' : note === 'warn' ? 'shadow-[inset_2px_0_0_var(--k-champagne)]' : ''}`}
    >
      <a className="text-[14px] leading-[1.35] font-medium text-ink no-underline" href={`/${tenant}/objects/opportunity/${d.id}`}>{d.name}</a>
      {typeof d.companyId === 'string' && <CompanyLine id={d.companyId} />}
      {note && <span className={`text-sm font-semibold ${note === 'critical' ? 'text-status-critical-text' : 'text-champagne-text'}`}>{t(note === 'critical' ? 'boardUi.closePassed' : 'boardUi.quiet')}</span>}
      <span className="flex items-center gap-2 text-[13px]">
        {d.amount && <span className="font-semibold tabular-nums" title={formatMoney(d.amount, { locale })}>{compactMoney(d.amount, locale)}</span>}
        {closeLabel && <span className={`tabular-nums ${note === 'critical' ? 'text-status-critical-text' : 'text-slate'}`}>{closeLabel}</span>}
        <OwnerDot id={d.ownerId} />
      </span>
      <span className="absolute top-1 right-1">
        <DropdownMenu
          align="end"
          trigger={<IconButton label={t('board.moveCard')} variant="ghost" size="sm" className="opacity-0 focus:opacity-100" icon={<MoreIcon size={14} />} />}
          items={moveTargets(stages, stage.key).map((target) => ({ label: t('board.moveTo', { stage: target.name }), onSelect: () => onMove(d, target) }))}
        />
      </span>
    </li>
  );
}

/** Kanban of deals for one pipeline: per-stage totals and weighted totals, a closed-this-month column and a pipeline switcher. */
export function PipelineBoardPage() {
  const t = useTranslations('sales');
  const tShell = useTranslations('shell');
  const tViews = useTranslations('views');
  const locale = useLocale();
  const qc = useQueryClient();
  const tenant = getTenant();
  const pipelines = useQuery({ queryKey: qk(tenant, 'sales', 'pipelines'), queryFn: () => sales.pipelines() });
  const [picked, setPicked] = useState<string | null>(null);
  const current = picked ?? pipelines.data?.find((p) => p.isDefault)?.id ?? pipelines.data?.[0]?.id ?? null;
  const isDefault = pipelines.data?.find((p) => p.id === current)?.isDefault ?? false;

  const board = useQuery({ queryKey: qk(tenant, 'sales', 'board', current), queryFn: () => sales.board(current!), enabled: !!current });
  const deals = useQuery({
    queryKey: qk(tenant, 'sales', 'deals', current),
    enabled: !!current,
    queryFn: async () => {
      const filter = isDefault ? { or: [{ pipelineId: { eq: current } }, { pipelineId: { isEmpty: true } }] } : { pipelineId: { eq: current } };
      return (await api.get<ListResponse<Deal>>('/records/opportunity', { query: { filter: JSON.stringify(filter), limit: 200 } })).data;
    },
  });
  const meta = useObjectMeta('opportunity');
  const reasons = (meta.data?.fields.find((f) => f.apiName === 'winLossReason')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  const [closing, setClosing] = useState<{ deal: Deal; stage: BoardStage } | null>(null);
  const [reason, setReason] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);

  const move = useMutation({
    mutationFn: ({ deal, stage, winLossReason }: { deal: Deal; stage: BoardStage; winLossReason?: string }) =>
      api.patch(`/records/opportunity/${deal.id}`, { stage: stage.key, ...(winLossReason ? { winLossReason } : {}) }, { ifMatch: deal.updatedAt }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk(tenant, 'sales') });
      setClosing(null);
      setReason('');
    },
    onError: (e) => notify.error(e),
  });

  const request = (deal: Deal, stage: BoardStage) => {
    if (deal.stage === stage.key) return;
    if (needsReason(stage) && !deal.winLossReason) setClosing({ deal, stage });
    else move.mutate({ deal, stage });
  };

  const stages = board.data?.stages ?? [];
  const openStages = stages.filter((s) => s.type === 'OPEN');
  const wonStages = stages.filter((s) => s.type === 'WON');
  const lostStages = stages.filter((s) => s.type === 'LOST');
  const openCount = openStages.reduce((n, s) => n + s.count, 0);
  const openTotal = sumTotals(openStages.map((s) => s.total));
  const weightedTotal = sumTotals(openStages.map((s) => s.weighted));
  const pipelineName = pipelines.data?.find((p) => p.id === current)?.name ?? board.data?.pipeline.name ?? t('board.title');
  const month = userDateTimeFormat(locale, { month: 'long' }).format(new Date());
  const dropOn = (stage: BoardStage | undefined) => {
    const d = (deals.data ?? []).find((x) => x.id === dragId);
    if (d && stage) request(d, stage);
    setDragId(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <BreadcrumbSlot><Breadcrumb items={[{ label: tShell('rail.opportunities') }, { label: pipelineName }]} navLabel={tViews('breadcrumb')} /></BreadcrumbSlot>
      <PageTitle>{pipelineName}</PageTitle>
      <div className="flex flex-col px-6 pt-[22px] max-sm:px-4">
        <div className="flex flex-wrap items-center gap-4 pb-3">
          <div className="flex flex-1 flex-col gap-2">
            <DropdownMenu
              align="start"
              trigger={
                <button type="button" aria-haspopup="listbox" aria-label={t('board.pipeline')} className="inline-flex h-10 items-center gap-2 self-start rounded-control border border-ring-control bg-surface pr-2.5 pl-3 text-md font-semibold text-ink">
                  <BoardIcon size={16} aria-hidden />
                  {pipelineName}
                  <ChevronDownIcon size={16} aria-hidden />
                </button>
              }
              items={(pipelines.data ?? []).map((p) => ({ label: p.name, onSelect: () => setPicked(p.id) }))}
            />
            {board.data && (
              <p className="m-0 text-md text-slate-strong" data-testid="board-summary">
                <b className="font-semibold whitespace-nowrap text-ink tabular-nums">{compactTotals(openTotal, locale)}</b> {t('boardUi.open')} · <b className="font-semibold whitespace-nowrap text-ink tabular-nums">{compactTotals(weightedTotal, locale)}</b> {t('boardUi.weightedShort')} · <b className="font-semibold whitespace-nowrap text-ink tabular-nums">{openCount}</b> {t('boardUi.deals')}
              </p>
            )}
          </div>
          <Button variant="primary" className="h-10 rounded-control" leftIcon={<PlusIcon size={16} aria-hidden />} onClick={() => openSidePanel('actions.create', { object: 'opportunity' })}>{t('boardUi.new')}</Button>
        </div>
      </div>

      {board.isLoading || deals.isLoading ? <div className="px-6"><Skeleton className="h-64" /></div> : !board.data ? <EmptyState title={t('board.empty')} /> : (
        <div className="flex min-h-0 flex-1 overflow-x-auto border-t border-ring px-3 pt-3.5 pb-6" data-testid="pipeline-board">
          {openStages.map((s, i) => {
            const cards = (deals.data ?? []).filter((d) => d.stage === s.key);
            const hidden = Math.max(0, s.count - cards.length);
            return (
              <section
                key={s.key}
                aria-label={s.name}
                className={`relative flex min-w-52 flex-1 basis-0 flex-col gap-2 px-3.5 ${i > 0 ? 'border-l border-divider' : ''}`}
                onDragOver={(e) => { if (dragId) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); dropOn(s); }}
              >
                <div className={`flex flex-col gap-[3px] border-b-2 pt-1 pb-2 ${RULES[Math.min(i, 3)]}`}>
                  <span className="flex items-center gap-2">
                    <StageChip tone={STAGE_TAGS[i % STAGE_TAGS.length]!}>{s.name}</StageChip>
                    <span className="text-[13px] text-slate tabular-nums">{s.count}</span>
                    <span className="ml-auto text-sm text-slate tabular-nums">{s.probability}%</span>
                  </span>
                  <span className="flex items-baseline gap-2">
                    <span className="text-[16px] font-semibold tabular-nums" title={formatTotals(s.total, locale)} data-testid={`total-${s.key}`}>{compactTotals(s.total, locale)}</span>
                    <span className="text-[12.5px] text-slate tabular-nums" data-testid={`weighted-${s.key}`}>{t('boardUi.weighted', { amount: compactTotals(s.weighted, locale) })}</span>
                  </span>
                </div>
                <ul role="list" className="m-0 flex list-none flex-col gap-2 p-0">
                  {cards.map((d) => <DealCard key={d.id} deal={d} stage={s} stages={stages} locale={locale} tenant={tenant} onMove={request} onDrag={setDragId} />)}
                  {hidden > 0 && <li><a href={`/${tenant}/objects/opportunity`} className="px-0.5 py-1 text-[13px] text-slate-strong no-underline">{t('boardUi.more', { count: hidden })}</a></li>}
                </ul>
              </section>
            );
          })}
          <section
            aria-label={t('boardUi.closedMonth')}
            className="flex w-[200px] shrink-0 flex-col gap-2 border-l border-divider bg-surface-sunken px-3.5"
            onDragOver={(e) => { if (dragId && wonStages[0]) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); dropOn(wonStages[0]); }}
          >
            <div className="flex flex-col gap-[3px] border-b-2 border-ring-control pt-1 pb-2">
              <span className="flex items-center gap-2">
                <StageChip tone="moss">{t('boardUi.closedWon')}</StageChip>
                <span className="text-[13px] text-slate tabular-nums">{wonStages.reduce((n, s) => n + s.count, 0)}</span>
              </span>
              <span className="text-[16px] font-semibold tabular-nums" data-testid="total-won">{compactTotals(sumTotals(wonStages.map((s) => s.total)), locale)}</span>
              <span className="text-[12px] text-slate">{t('boardUi.monthLost', { month, count: lostStages.reduce((n, s) => n + s.count, 0), amount: compactTotals(sumTotals(lostStages.map((s) => s.total)), locale) })}</span>
            </div>
            <span className="text-[12.5px] leading-normal text-slate-strong">{t('boardUi.closedNote')}</span>
          </section>
        </div>
      )}

      <Dialog
        open={!!closing}
        onOpenChange={(o) => { if (!o) setClosing(null); }}
        title={t('board.closeTitle', { stage: closing?.stage.name ?? '' })}
        description={t('board.closeHint')}
        footer={<>
          <Button variant="ghost" onClick={() => setClosing(null)}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!reason || move.isPending} onClick={() => closing && move.mutate({ deal: closing.deal, stage: closing.stage, winLossReason: reason })}>{t('board.close')}</Button>
        </>}
      >
        <Field label={t('board.reason')}>{(id) => <Select id={id} value={reason} onValueChange={setReason} options={reasons} />}</Field>
      </Dialog>
    </div>
  );
}
