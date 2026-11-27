'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Button, Dialog, DropdownMenu, EmptyState, Field, IconButton, Select, Skeleton } from '@kasuwa/ui';
import { MoreHorizontal } from 'lucide-react';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, Money, RecordRow } from '@/lib/contracts';
import { formatMoney } from '@/lib/format';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useObjectMeta } from '@/features/objects/use-object';
import { sales, type BoardStage } from './api';
import { RottingBadge } from './rotting-badge';
import { formatTotals, moveTargets, needsReason } from './totals';

type Deal = RecordRow & { name?: string; stage?: string; amount?: Money | null; probability?: number | null; isRotting?: boolean; rottingSince?: string | null };

/** Kanban of deals for one pipeline, with per-stage totals, weighted totals, rotting badges and a pipeline switcher. */
export function PipelineBoardPage() {
  const t = useTranslations('sales');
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

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <BreadcrumbSlot><span className="font-medium">{t('board.title')}</span></BreadcrumbSlot>
      <div className="flex items-end gap-3">
        <h1 className="text-xl font-semibold">{t('board.title')}</h1>
        <Field label={t('board.pipeline')} className="w-64">
          {(id) => <Select id={id} value={current ?? ''} onValueChange={setPicked} options={(pipelines.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />}
        </Field>
      </div>

      {board.isLoading || deals.isLoading ? <Skeleton className="h-64" /> : !board.data ? <EmptyState title={t('board.empty')} /> : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto" data-testid="pipeline-board">
          {board.data.stages.map((s) => {
            const cards = (deals.data ?? []).filter((d) => d.stage === s.key);
            return (
              <section
                key={s.key}
                aria-label={s.name}
                className="flex w-72 shrink-0 flex-col rounded-md border border-border bg-surface-muted"
                onDragOver={(e) => { if (dragId) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); const d = (deals.data ?? []).find((x) => x.id === dragId); if (d) request(d, s); setDragId(null); }}
              >
                <header className="flex flex-col gap-0.5 border-b border-border p-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{s.name}</span>
                    <Badge>{s.count}</Badge>
                    {s.rottingCount > 0 && <span className="ml-auto text-xs text-danger" data-testid={`rot-count-${s.key}`}>{t('board.rotting', { count: s.rottingCount })}</span>}
                  </div>
                  <span className="text-sm text-fg-muted" data-testid={`total-${s.key}`}>{formatTotals(s.total, locale)}</span>
                  {s.type === 'OPEN' && <span className="text-xs text-fg-muted" data-testid={`weighted-${s.key}`}>{t('board.weighted', { amount: formatTotals(s.weighted, locale), probability: s.probability })}</span>}
                </header>
                <ul className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto p-2">
                  {cards.map((d) => (
                    <li key={d.id} draggable data-testid={`deal-${d.id}`} onDragStart={() => setDragId(d.id)} onDragEnd={() => setDragId(null)} className="group rounded-md border border-border bg-surface p-2 shadow-sm">
                      <div className="flex items-start justify-between gap-1">
                        <a className="min-w-0 truncate font-medium hover:underline" href={`/${tenant}/objects/opportunity/${d.id}`}>{d.name}</a>
                        <DropdownMenu
                          align="end"
                          trigger={<IconButton label={t('board.moveCard')} variant="ghost" size="sm" icon={<MoreHorizontal size={14} />} />}
                          items={moveTargets(board.data.stages, s.key).map((target) => ({ label: t('board.moveTo', { stage: target.name }), onSelect: () => request(d, target) }))}
                        />
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-sm text-fg-muted">
                        <span>{d.amount ? formatMoney(d.amount, { locale }) : '–'}</span>
                        {d.isRotting && <RottingBadge since={d.rottingSince} />}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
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
