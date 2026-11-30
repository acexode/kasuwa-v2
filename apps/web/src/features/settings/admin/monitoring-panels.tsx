'use client';

import { useTranslations } from 'next-intl';
import { Card, Tag, SkeletonRows } from '@kasuwa/ui';
import { useData } from '../security/use-s1';

export type AppHealth = {
  slug: string; installs: number; failed: number; versions: string[]; lastRunAt: string | null; lastJobAt: string | null;
  failedJobs7d: number; functionRuns24h: number; functionErrors24h: number; status: 'healthy' | 'attention';
  workspaces: { workspace: string; version: string; status: string; error: string | null }[];
};
export type Failure = { app: string; kind: string; message: string | null; at: string; workspace: string };
export type AppsHealth = { apps: AppHealth[]; recentFailures: Failure[] };
export type Worker = {
  name: string; counts: Record<string, number>; lastCompletedAt: string | null; lastFailedAt: string | null; status: 'idle' | 'busy' | 'failing';
  recentFailures: { id: string | null; name: string; reason: string | null; attemptsMade: number; at: string | null }[];
};

const when = (iso: string | null, never: string) => (iso ? new Date(iso).toLocaleString() : never);

/** Pure: which tag colour a worker status gets. */
export const workerColor = (s: Worker['status']): 'red' | 'amber' | 'green' => (s === 'failing' ? 'red' : s === 'busy' ? 'amber' : 'green');

export function AppsHealthPanel() {
  const t = useTranslations('wsettings.admin.apps');
  const q = useData<AppsHealth>('/admin/apps/health');
  const d = q.data;
  if (!d) return null;
  return (
    <div className="flex flex-col gap-3 pt-3">
      <Card className="divide-y divide-border p-0">
        {d.apps.map((a) => (
          <div key={a.slug} className="flex flex-col gap-1 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{a.slug}</span>
              <Tag color={a.status === 'healthy' ? 'green' : 'red'}>{t(`status.${a.status}`)}</Tag>
              <span className="text-sm text-fg-muted">{t('installs', { n: a.installs })} · {a.versions.join(', ')}</span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
              <span>{t('lastRun', { when: when(a.lastRunAt, t('never')) })}</span>
              <span>{t('lastJob', { when: when(a.lastJobAt, t('never')) })}</span>
              <span>{t('functionErrors', { errors: a.functionErrors24h, runs: a.functionRuns24h })}</span>
              <span>{t('failedJobs', { n: a.failedJobs7d })}</span>
            </div>
          </div>
        ))}
        {d.apps.length === 0 ? <div className="p-3 text-fg-muted">{t('none')}</div> : null}
      </Card>
      <h3 className="font-medium">{t('recent')}</h3>
      <Card className="divide-y divide-border p-0">
        {d.recentFailures.map((f, i) => (
          <div key={`${f.app}${f.at}${i}`} className="p-3 text-sm">
            <div className="font-medium">{f.app} <span className="text-fg-muted">{f.kind} · {f.workspace} · {new Date(f.at).toLocaleString()}</span></div>
            <div className="text-danger">{f.message ?? t('noMessage')}</div>
          </div>
        ))}
        {d.recentFailures.length === 0 ? <div className="p-3 text-fg-muted">{t('noFailures')}</div> : null}
      </Card>
    </div>
  );
}

export function WorkersPanel() {
  const t = useTranslations('wsettings.admin.workers');
  const q = useData<Worker[]>('/admin/workers');
  return (
    <div className="flex flex-col gap-3 pt-3">
      <Card className="divide-y divide-border p-0">
        {q.isPending && <SkeletonRows count={3} />}
      {(q.data ?? []).map((w) => (
          <div key={w.name} className="flex flex-col gap-1 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1 font-medium">{w.name}</span>
              <Tag color={workerColor(w.status)}>{t(`status.${w.status}`)}</Tag>
              {(['waiting', 'active', 'failed'] as const).map((k) => <Tag key={k} color="gray">{t(`counts.${k}`)}: {w.counts[k] ?? 0}</Tag>)}
            </div>
            <div className="flex flex-wrap gap-x-4 text-sm text-fg-muted">
              <span>{t('lastCompleted', { when: when(w.lastCompletedAt, t('never')) })}</span>
              <span>{t('lastFailed', { when: when(w.lastFailedAt, t('never')) })}</span>
            </div>
            {w.recentFailures.map((f) => (
              <div key={`${f.id}${f.at}`} className="text-sm text-danger">{f.name} #{f.id}: {f.reason ?? t('noReason')}</div>
            ))}
          </div>
        ))}
        {q.data?.length === 0 ? <div className="p-3 text-fg-muted">{t('none')}</div> : null}
      </Card>
    </div>
  );
}
