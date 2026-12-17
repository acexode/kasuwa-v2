'use client';

import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Avatar, Button, Checkbox, DateTimePicker, Field, IconButton, Input, Select, Skeleton, Tag, ChevronDownIcon, ChevronRightIcon, PlusIcon, TrashIcon } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { ActivityEmpty } from './activity-empty';
import { useCreateTask, useDeleteTask, useMembers, useTasks, useUpdateTask, type Target, type Task } from './api';
import { AlsoOn } from './linked-chips';
import { groupTasks } from './task-groups';
import { LoadError } from '@/shell/load-error';

const REMINDERS = [{ v: 'none', minutes: [] as number[] }, { v: '10', minutes: [10] }, { v: '60', minutes: [60] }, { v: '1440', minutes: [1440] }] as const;

/** Pure: is this task overdue? */
export const isOverdue = (t: Pick<Task, 'dueAt' | 'status'>, now = new Date()): boolean => t.status !== 'DONE' && !!t.dueAt && new Date(t.dueAt) < now;

/** One task: checkbox, title with "Also on" chips when it is linked elsewhere, assignee, due. `here` is the record being viewed. */
export function TaskRow({ task, members, here }: { task: Task; members: Map<string, string>; here?: Target }) {
  const t = useTranslations('recordPage.tasks');
  const fmt = useFormat();
  const update = useUpdateTask();
  const del = useDeleteTask();
  const done = task.status === 'DONE';
  const assignee = task.assigneeId ? members.get(task.assigneeId) : undefined;
  return (
    <li className="group/task flex items-start gap-3 border-b border-divider px-1 py-2.5 last:border-b-0">
      <Checkbox
        aria-label={done ? t('markOpen', { title: task.title }) : t('markDone', { title: task.title })}
        checked={done}
        className="mt-0.5"
        onCheckedChange={(c) => update.mutate({ id: task.id, patch: { status: c === true ? 'DONE' : 'TODO' } }, { onError: (e) => notify.error(e) })}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={done ? 'truncate text-base text-slate line-through' : 'truncate text-base text-ink'}>{task.title}</span>
        {here && <AlsoOn targets={task.targets} here={here} />}
      </div>
      {assignee && <span title={assignee}><Avatar name={assignee} size="xs" /></span>}
      {task.dueAt && <Tag color={isOverdue(task) ? 'red' : 'gray'}>{fmt.date(task.dueAt)}</Tag>}
      <IconButton size="sm" variant="ghost" className="opacity-0 focus-visible:opacity-100 group-hover/task:opacity-100" label={t('delete', { title: task.title })} icon={<TrashIcon size={12} />} onClick={() => del.mutate(task.id, { onError: (e) => notify.error(e) })} />
    </li>
  );
}

export function NewTaskForm({ target, onDone }: { target?: Target; onDone?: () => void }) {
  const t = useTranslations('recordPage.tasks');
  const fmt = useFormat();
  const create = useCreateTask(target);
  const members = useMembers();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [assignee, setAssignee] = useState('_me');
  const [reminder, setReminder] = useState<string>('none');
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-card bg-surface-sunken p-2"
      aria-label={t('new')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        const minutes = REMINDERS.find((r) => r.v === reminder)?.minutes ?? [];
        create.mutate(
          { title: title.trim(), dueAt: due || null, assigneeId: assignee === '_me' ? undefined : assignee, reminderOffsetsMinutes: due ? [...minutes] : [] },
          { onSuccess: () => { setTitle(''); setDue(''); setReminder('none'); onDone?.(); }, onError: (err) => notify.error(err) },
        );
      }}
    >
      <Field label={t('titleLabel')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('titlePlaceholder')} />}</Field>
      <Field label={t('due')}>{(id) => <DateTimePicker id={id} value={due || null} onValueChange={(v) => setDue(v ?? '')} locale={fmt.locale} weekStartsOn={fmt.weekStartsOn} />}</Field>
      <Field label={t('assignee')}>
        {(id) => <Select id={id} value={assignee} onValueChange={setAssignee} options={[{ value: '_me', label: t('me') }, ...(members.data ?? []).map((m) => ({ value: m.id, label: m.name }))]} />}
      </Field>
      {due && (
        <Field label={t('reminder')}>
          {(id) => <Select id={id} value={reminder} onValueChange={setReminder} options={REMINDERS.map((r) => ({ value: r.v, label: t(`reminders.${r.v}`) }))} />}
        </Field>
      )}
      <Button type="submit" size="sm" leftIcon={<PlusIcon size={14} />} disabled={create.isPending || !title.trim()}>{t('add')}</Button>
    </form>
  );
}

/** TASKS widget: tasks linked to this record, grouped Overdue / Today / Upcoming / No date, completed ones folded away. */
export function TasksWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.tasks');
  const tw = useTranslations('recordPage.ws');
  const target = { object, id: recordId };
  const tasks = useTasks(target);
  const members = useMembers();
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  if (tasks.error) return <LoadError error={tasks.error} onRetry={() => void tasks.refetch()} />;
  if (!tasks.data) return <Skeleton className="h-20 w-full" />;
  const names = new Map((members.data ?? []).map((m) => [m.id, m.name]));
  const groups = groupTasks(tasks.data);
  const open = groups.filter((g) => g.key !== 'done');
  const done = groups.find((g) => g.key === 'done');
  const Chevron = showDone ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="flex flex-col gap-3">
      {tasks.data.length === 0 && !adding ? (
        <ActivityEmpty icon={CircleCheck} title={tw('empty.tasks.title')} hint={tw('empty.tasks.hint')} action={tw('empty.tasks.action')} onAction={() => setAdding(true)} />
      ) : (
        <>
          <NewTaskForm target={target} onDone={() => setAdding(false)} />
          {open.map((g) => (
            <section key={g.key} aria-label={t(`groups.${g.key}`)}>
              <h3 className="flex items-center gap-1.5 pb-1 text-xs font-semibold uppercase tracking-wider text-slate">
                {t(`groups.${g.key}`)}<span className="tabular-nums text-fg-subtle">{g.tasks.length}</span>
              </h3>
              <ul>{g.tasks.map((x) => <TaskRow key={x.id} task={x} members={names} here={target} />)}</ul>
            </section>
          ))}
          {done && (
            <section>
              <button type="button" aria-expanded={showDone} onClick={() => setShowDone((o) => !o)} className="flex items-center gap-1 text-sm text-slate hover:text-ink">
                <Chevron size={14} aria-hidden />{tw('completed', { count: done.tasks.length })}
              </button>
              {showDone && <ul>{done.tasks.map((x) => <TaskRow key={x.id} task={x} members={names} here={target} />)}</ul>}
            </section>
          )}
        </>
      )}
    </div>
  );
}
