'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { RetryIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useConfirm } from '@/shell/confirm';
import { useFormat } from '@/lib/preferences';
import { useData, useDo } from './hooks';

type Rotation = { id: string; status: 'running' | 'done' | 'failed'; total: number; processed: number; error: string | null };
type KeyStatus = { keyVersion: number; lastRotatedAt: string | null; rotation: Rotation | null };

/** Rotate key: a new key takes over at once, stored values are re-encrypted in the background and the page shows how far it got. */
export function KeyRotation() {
  const t = useTranslations('w23d.rotation');
  const f = useFormat();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useData<KeyStatus>('/compliance/key-rotation');
  const running = q.data?.rotation?.status === 'running';
  // Poll while a rotation runs.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'compliance', '/compliance/key-rotation') }), 2000);
    return () => clearInterval(id);
  }, [running, qc]);
  const start = useDo(() => api.post('/compliance/key-rotation'), { success: t('rotateStarted') });
  const r = q.data?.rotation;
  const pct = r && r.total > 0 ? Math.min(100, Math.round((r.processed / r.total) * 100)) : r?.status === 'done' ? 100 : 0;
  const onRotate = async () => {
    if (await confirm({ title: t('rotateConfirmTitle'), description: t('rotateConfirmBody'), confirmLabel: t('rotate'), danger: false })) start.mutate(undefined);
  };
  return (
    <span className="flex min-w-[200px] flex-col items-end gap-1">
      <button type="button" disabled={running || start.isPending} onClick={() => void onRotate()} className="inline-flex h-8 items-center gap-2 rounded-nav border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50">
        <RetryIcon size={16} aria-hidden />{t('rotate')}
      </button>
      {running && r ? (
        <span role="status" className="flex w-full flex-col gap-1">
          <span role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="block h-1.5 overflow-hidden rounded-full bg-divider"><span className="block h-full rounded-full bg-jade" style={{ width: `${pct}%` }} /></span>
          <span className="text-right text-[12px] text-slate">{t('rotateProgress', { done: f.number(r.processed), total: f.number(r.total) })}</span>
        </span>
      ) : r?.status === 'failed' ? (
        <span role="alert" className="text-[12px] text-danger">{t('rotateFailed', { error: r.error ?? '' })}</span>
      ) : (
        <span className="text-[12px] text-slate">{q.data?.lastRotatedAt ? t('rotatedAt', { when: f.dateTime(q.data.lastRotatedAt), version: q.data.keyVersion }) : t('neverRotated', { version: q.data?.keyVersion ?? 1 })}</span>
      )}
    </span>
  );
}
