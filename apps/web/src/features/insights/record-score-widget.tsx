'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Skeleton, Tag } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

type Suggestions = {
  score: { score: number; grade: string; explanation: string | null; reasons: { feature: string; label: string; direction: 'positive' | 'negative' | 'neutral' }[] } | null;
  actions: { id: string; title: string; reason: string; priority: 'high' | 'medium' | 'low' }[];
};
const PRIORITY = { high: 'red', medium: 'amber', low: 'gray' } as const;

/** Record-page widget: the record's score with reasons, and next-best actions. Shows nothing useful for unscorable objects. */
export function ScoreWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('insights');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'records', object, recordId, 'suggestions');
  const q = useQuery({ queryKey: key, enabled: !editing, retry: false, queryFn: async () => (await api.get<ItemResponse<Suggestions>>(`/records/${object}/${recordId}/suggestions`)).data });
  const recompute = useMutation({ mutationFn: () => api.post(`/records/${object}/${recordId}/score`), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });
  if (editing) return <p className="text-fg-muted">{t('widget.title')}</p>;
  if (q.isPending) return <Skeleton className="h-20 w-full" />;
  if (q.error || !q.data) return <p className="text-sm text-fg-muted">{t('widget.unavailable')}</p>;
  const { score, actions } = q.data;
  return (
    <div className="flex flex-col gap-3">
      {score && (
        <div>
          <div className="flex items-center justify-between"><span className="text-2xl font-semibold tabular-nums">{score.score}</span><Tag color={score.grade === 'A' ? 'green' : score.grade === 'B' ? 'blue' : score.grade === 'C' ? 'amber' : 'red'}>{score.grade}</Tag></div>
          {score.explanation && <p className="mt-1 text-sm text-fg-muted">{score.explanation}</p>}
          <ul className="mt-2 flex flex-wrap gap-1">{score.reasons.slice(0, 5).map((r) => <li key={r.feature}><Tag color={r.direction === 'positive' ? 'green' : r.direction === 'negative' ? 'red' : 'gray'}>{r.label}</Tag></li>)}</ul>
          <Button size="sm" variant="ghost" disabled={recompute.isPending} onClick={() => recompute.mutate()}>{t('widget.recompute')}</Button>
        </div>
      )}
      <div>
        <h3 className="mb-1 text-sm font-medium">{t('widget.actions')}</h3>
        {actions.length === 0 ? <p className="text-sm text-fg-muted">{t('widget.noActions')}</p> : (
          <ul className="flex flex-col gap-1">{actions.map((a) => <li key={a.id} className="text-sm"><Tag color={PRIORITY[a.priority]}>{t(`widget.priority.${a.priority}`)}</Tag> <strong>{a.title}</strong> <span className="text-fg-muted">{a.reason}</span></li>)}</ul>
        )}
      </div>
    </div>
  );
}
