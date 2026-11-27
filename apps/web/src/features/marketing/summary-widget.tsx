'use client';

import { useTranslations } from 'next-intl';
import { Skeleton, Tag } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useMk } from './hooks';

type Score = { rule: { score: number; grade: string | null; breakdown: { rule: string; points: number }[] } | null; ai: { score: number; grade?: string } | null };
type Attribution = { first: { campaign: string | null; source: string | null } | null; last: { campaign: string | null; source: string | null } | null; count: number };
type Visit = { path: string; occurredAt: string };

const label = (t: { campaign: string | null; source: string | null } | null) => (t ? t.campaign ?? t.source ?? '-' : '-');

/**
 * Record-page widget (registered as the custom widget `marketing-summary`): rule score next to the AI score, first and last
 * campaign touch and recent web visits. Works on contacts; on opportunities it shows the contact's attribution only.
 */
export function MarketingSummaryWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('marketing');
  const isPerson = object === 'person';
  const supported = isPerson || object === 'opportunity';
  const score = useMk<Score>(isPerson && !editing ? `/marketing/scoring/people/${recordId}` : null);
  const attr = useMk<Attribution>(supported && !editing ? `/marketing/attribution/${object}/${recordId}` : null);
  const visits = useMk<Visit[]>(isPerson && !editing ? `/marketing/tracking/people/${recordId}/visits` : null);
  if (editing || !supported) return <p className="text-sm text-fg-muted">{t('widget.placeholder')}</p>;
  if (attr.isLoading) return <Skeleton className="h-16" />;
  return (
    <div className="flex flex-col gap-2 text-sm">
      {isPerson && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-fg-muted">{t('widget.score')}</span>
          {score.data?.rule ? <><Tag color="blue">{score.data.rule.score}</Tag>{score.data.rule.grade && <Tag color="green">{score.data.rule.grade}</Tag>}</> : <span className="text-fg-muted">{t('widget.noScore')}</span>}
          <span className="text-fg-muted">{t('widget.aiScore')}</span>
          {score.data?.ai ? <Tag color="purple">{score.data.ai.score}</Tag> : <span className="text-fg-muted">{t('widget.noScore')}</span>}
        </div>
      )}
      <p><span className="text-fg-muted">{t('widget.firstTouch')}</span> {label(attr.data?.first ?? null)} · <span className="text-fg-muted">{t('widget.lastTouch')}</span> {label(attr.data?.last ?? null)}</p>
      {isPerson && (
        <div>
          <p className="text-fg-muted">{t('widget.visits')}</p>
          {!visits.data?.length ? <p className="text-fg-muted">{t('widget.noVisits')}</p> : <ul>{visits.data.slice(0, 5).map((v, i) => <li key={i}>{v.path} <span className="text-fg-muted">{new Date(v.occurredAt).toLocaleString()}</span></li>)}</ul>}
        </div>
      )}
    </div>
  );
}
