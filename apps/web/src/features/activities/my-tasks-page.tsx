'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { EmptyState, Skeleton, Switch } from '@kasuwa/ui';
import { useMembers, useMyTasks } from './api';
import { groupTasks } from './task-groups';
import { NewTaskForm, TaskRow } from './tasks-widget';
import { LoadError } from '@/shell/load-error';

export { groupTasks };

export function MyTasksPage() {
  const t = useTranslations('recordPage.tasks');
  const { tenant } = useParams<{ tenant: string }>();
  const [showDone, setShowDone] = useState(false);
  const tasks = useMyTasks(showDone);
  const members = useMembers();
  const names = new Map((members.data ?? []).map((m) => [m.id, m.name]));
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-2">
      <div className="flex items-center gap-3">
        <h1 className="flex-1 text-xl font-semibold">{t('myTasks')}</h1>
        <Switch checked={showDone} onCheckedChange={setShowDone} label={t('showCompleted')} />
      </div>
      <NewTaskForm />
      {tasks.error && <LoadError error={tasks.error} onRetry={() => void tasks.refetch()} />}
      {!tasks.data && !tasks.error && <Skeleton className="h-32 w-full" />}
      {tasks.data && tasks.data.length === 0 && <EmptyState title={t('noneMine')} description={t('noneMineHint')} />}
      {tasks.data && groupTasks(tasks.data).map((grp) => (
        <section key={grp.key} aria-label={t(`groups.${grp.key}`)} className="flex flex-col gap-1">
          <h2 className="text-sm font-medium text-fg-muted">{t(`groups.${grp.key}`)} ({grp.tasks.length})</h2>
          <div className="flex flex-col gap-1">
            {grp.tasks.map((task) => (
              <div key={task.id} className="flex flex-col">
                <ul><TaskRow task={task} members={names} /></ul>
                {task.targets[0] && (
                  <Link className="px-2 text-xs text-primary-fg hover:underline" href={`/${tenant}/objects/${task.targets[0].object}/${task.targets[0].id}`}>
                    {t('openRecord', { object: task.targets[0].object })}
                  </Link>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
