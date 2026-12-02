'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Dialog } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { diffFields, fieldLabel, resolvedBody, showValue, type FieldDiff, type Pick } from './conflict-logic';
import { resolveQueued } from './offline-api';
import type { QueuedWrite } from './queue';

type Loaded = { diffs: FieldDiff[]; updatedAt?: string };

/** Only record edits can be compared field by field. */
export const canReview = (j: QueuedWrite): boolean => j.method === 'PATCH' && /^\/records\/[^/]+\/[^/]+$/.test(j.path) && !!j.body && typeof j.body === 'object';

/** Offline conflict screen: each field my edit changed, my value next to the server's, and a pick per field. */
export function ConflictScreen({ job, onClose, onResolved }: { job: QueuedWrite | null; onClose: () => void; onResolved: () => void }) {
  const t = useTranslations('offline');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLoaded(null); setFailed(false); setPicks({});
    if (!job) return;
    let live = true;
    api.get<{ data: Record<string, unknown> }>(job.path)
      .then((r) => { if (live) setLoaded({ diffs: diffFields(job.body as Record<string, unknown>, r.data), updatedAt: typeof r.data.updatedAt === 'string' ? r.data.updatedAt : undefined }); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [job]);

  const diffs = loaded?.diffs ?? [];
  const pick = (f: string) => picks[f] ?? 'mine';
  const setAll = (p: Pick) => setPicks(Object.fromEntries(diffs.map((d) => [d.field, p])));
  const apply = async () => {
    if (!job || !loaded) return;
    setBusy(true);
    try {
      await resolveQueued(job.id, resolvedBody(diffs, picks), loaded.updatedAt);
      onResolved();
      onClose();
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={!!job} onOpenChange={(o) => { if (!o) onClose(); }} title={t('review.title')} description={t('review.body')} size="lg" closeLabel={t('review.close')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('review.cancel')}</Button>
          <Button loading={busy} disabled={!loaded} onClick={() => void apply()}>{t('review.apply')}</Button>
        </>
      }>
      {failed && <p role="alert" className="text-sm text-status-critical-text">{t('review.loadFailed')}</p>}
      {!failed && !loaded && <p role="status" className="text-sm text-fg-muted">{t('review.loading')}</p>}
      {loaded && diffs.length === 0 && <p className="text-sm text-fg-muted">{t('review.nothingDiffers')}</p>}
      {loaded && diffs.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setAll('mine')}>{t('review.allMine')}</Button>
            <Button size="sm" variant="secondary" onClick={() => setAll('theirs')}>{t('review.allTheirs')}</Button>
          </div>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {diffs.map((d) => (
              <li key={d.field}>
                <fieldset className="m-0 border-0 p-0">
                  <legend className="mb-1 text-sm font-semibold">{fieldLabel(d.field)}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(['mine', 'theirs'] as const).map((side) => {
                      const on = pick(d.field) === side;
                      return (
                        <label key={side} className={`flex cursor-pointer flex-col gap-0.5 rounded-[10px] p-2.5 text-sm focus-within:ring-2 focus-within:ring-focus ${on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]'}`}>
                          <span className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                            <input type="radio" name={`pick-${d.field}`} checked={on} onChange={() => setPicks((p) => ({ ...p, [d.field]: side }))} className="size-3.5" />
                            {t(side === 'mine' ? 'review.mine' : 'review.theirs')}
                          </span>
                          <span className="break-words">{showValue(d[side]) || t('review.empty')}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
