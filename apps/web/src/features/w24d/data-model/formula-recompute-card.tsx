'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Banner, Button, Card, ProgressBar } from '@kasuwa/ui';
import type { AdminObject } from '@/features/data-model/admin-model';
import { fmt, GroupLabel } from '@/features/data-model/data-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { dateLabel } from '@/features/settings/ws-ui';
import { useFormulaRecompute } from './use-formula-recompute';

/** Stored formula and rollup values are kept in step as records change; this recalculates all of them for one object after a bulk change. */
export function FormulaRecomputeCard({ object }: { object: AdminObject }) {
  const t = useTranslations('w24d.recompute');
  const locale = useLocale();
  const canEdit = useMyProfile().data?.permissionFlags.includes('DATA_MODEL') ?? false;
  const { state, run } = useFormulaRecompute(object.id);
  const formulas = object.fields.filter((f) => f.isActive && (f.type === 'FORMULA' || f.settings?.rollup));

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <GroupLabel>{t('eyebrow')}</GroupLabel>
        <h3 className="m-0 text-lg font-semibold">{t('title')}</h3>
        <p className="m-0 text-[13px] text-slate">{t('lead')}</p>
      </div>
      {formulas.length ? (
        <p className="m-0 text-[14px]">{t('fields', { n: formulas.length, names: formulas.map((f) => f.label).join(', ') })}</p>
      ) : (
        <p className="m-0 text-[13px] text-slate">{t('none')}</p>
      )}
      {state.status === 'running' ? <ProgressBar label={t('progress')} value={state.progress} /> : null}
      {state.status === 'running' ? <p role="status" className="m-0 text-[13px] text-slate">{t('running', { pct: state.progress })}</p> : null}
      {state.status === 'done' ? <Banner tone="success">{t('done', { n: fmt(state.updated ?? 0, locale) })}</Banner> : null}
      {state.status === 'failed' ? <Banner tone="danger">{t('failed')}</Banner> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={!canEdit || state.status === 'running'} onClick={run}>{t('run')}</Button>
        <span className="text-[13px] text-slate">{canEdit ? (state.lastRunAt ? t('lastRun', { when: dateLabel(state.lastRunAt, locale) }) : t('neverRun')) : t('adminOnly')}</span>
      </div>
    </Card>
  );
}
