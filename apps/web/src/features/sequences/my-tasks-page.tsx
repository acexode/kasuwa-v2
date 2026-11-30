'use client';

import { useTranslations } from 'next-intl';
import { Button, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from '@/features/marketing/marketing-nav';
import { useMk, useMkAction } from '@/features/marketing/hooks';
import { KindTile } from '@/features/marketing/mkt-b-ui';
import { BodyRow, Crumbs, HeadRow, Pill, RelayHeader, RelayPage, Surface } from '@/features/relay/relay-ui';
import { getTenant } from '@/lib/api';

type Task = { id: string; kind: 'call' | 'manual'; title: string; dueAt: string; personId: string | null; personName: { firstName?: string; lastName?: string } | null; sequenceName: string };
const COLS = 'minmax(0,1.6fr) minmax(0,1fr) minmax(0,1.2fr) 168px 160px';

/** The rep's open sequence tasks, due first. */
export function MySequenceTasksPage() {
  const t = useTranslations('mktB.seq');
  const f = useFormat();
  const tenant = getTenant();
  const tasks = useMk<Task[]>('/sequences/my-tasks');
  const done = useMkAction(({ id, outcome }: { id: string; outcome: 'done' | 'skipped' }) => api.post(`/sequences/tasks/${id}/complete`, { outcome }), { success: t('taskDone') });
  const rows = tasks.data ?? [];
  return (
    <RelayPage>
      <MarketingNav current="sequences" />
      <Crumbs items={[{ label: t('crumb.marketing'), href: `/${tenant}/marketing/sequences` }, { label: t('crumb.sequences'), href: `/${tenant}/marketing/sequences` }, t('tasks.title')]} />
      <RelayHeader title={t('tasks.title')} count={tasks.data ? f.number(rows.length) : undefined} subtitle={t('tasks.subtitle')} />
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 860 }}>
          <HeadRow cols={COLS}><span>{t('tasks.task')}</span><span>{t('tasks.person')}</span><span>{t('col.sequence')}</span><span>{t('tasks.due')}</span><span /></HeadRow>
          {tasks.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : rows.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{t('noTasks')}</p> : rows.map((x) => {
            const late = new Date(x.dueAt).getTime() < Date.now();
            return (
              <BodyRow key={x.id} cols={COLS} min={56}>
                <span className="flex min-w-0 items-center gap-2"><KindTile kind={x.kind === 'call' ? 'call_task' : 'manual_task'} title={t(x.kind === 'call' ? 'kind.call_task' : 'kind.manual_task')} /><span className="truncate font-semibold">{x.title}</span></span>
                <span className="truncate text-[13px]">{[x.personName?.firstName, x.personName?.lastName].filter(Boolean).join(' ') || '—'}</span>
                <span className="truncate text-[13px] text-slate-strong">{x.sequenceName}</span>
                <span>{late ? <Pill tone="champagne">{f.dateTime(x.dueAt)}</Pill> : <span className="text-[13px] tabular-nums">{f.dateTime(x.dueAt)}</span>}</span>
                <span className="flex justify-end gap-2"><Button size="sm" variant="primary" onClick={() => done.mutate({ id: x.id, outcome: 'done' })}>{t('markDone')}</Button><Button size="sm" variant="ghost" onClick={() => done.mutate({ id: x.id, outcome: 'skipped' })}>{t('skip')}</Button></span>
              </BodyRow>
            );
          })}
        </div>
      </Surface>
    </RelayPage>
  );
}
