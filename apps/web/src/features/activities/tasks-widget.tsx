'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Checkbox, EmptyState, Field, IconButton, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useCreateTask, useDeleteTask, useMembers, useTasks, useUpdateTask, type Target, type Task } from './api';

const REMINDERS = [{ v: 'none', minutes: [] as number[] }, { v: '10', minutes: [10] }, { v: '60', minutes: [60] }, { v: '1440', minutes: [1440] }] as const;

/** Pure: is this task overdue? */
export const isOverdue = (t: Pick<Task, 'dueAt' | 'status'>, now = new Date()): boolean => t.status !== 'DONE' && !!t.dueAt && new Date(t.dueAt) < now;

export function TaskRow({ task, members }: { task: Task; members: Map<string, string> }) {
  const t = useTranslations('recordPage.tasks');
  const fmt = useFormat();
  const update = useUpdateTask();
  const del = useDeleteTask();
  const done = task.status === 'DONE';
  return (
    <li className="flex items-center gap-2 rounded-card bg-surface px-3 py-2 ring-1 ring-ring">
      <Checkbox
        aria-label={done ? t('markOpen', { title: task.title }) : t('markDone', { title: task.title })}
        checked={done}
        onCheckedChange={(c) => update.mutate({ id: task.id, patch: { status: c === true ? 'DONE' : 'TODO' } }, { onError: (e) => notify.error(e) })}
      />
      <span className={done ? 'flex-1 truncate text-fg-muted line-through' : 'flex-1 truncate'}>{task.title}</span>
      {task.assigneeId && <span className="text-xs text-fg-muted">{members.get(task.assigneeId) ?? ''}</span>}
      {task.dueAt && <Tag color={isOverdue(task) ? 'red' : 'gray'}>{fmt.date(task.dueAt)}</Tag>}
      <IconButton size="sm" variant="ghost" label={t('delete', { title: task.title })} icon={<Trash2 size={12} />} onClick={() => del.mutate(task.id, { onError: (e) => notify.error(e) })} />
    </li>
  );
}

export function NewTaskForm({ target, onDone }: { target?: Target; onDone?: () => void }) {
  const t = useTranslations('recordPage.tasks');
  const create = useCreateTask(target);
  const members = useMembers();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [assignee, setAssignee] = useState('_me');
  const [reminder, setReminder] = useState<string>('none');
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      aria-label={t('new')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        const minutes = REMINDERS.find((r) => r.v === reminder)?.minutes ?? [];
        create.mutate(
          { title: title.trim(), dueAt: due ? new Date(due).toISOString() : null, assigneeId: assignee === '_me' ? undefined : assignee, reminderOffsetsMinutes: due ? [...minutes] : [] },
          { onSuccess: () => { setTitle(''); setDue(''); setReminder('none'); onDone?.(); }, onError: (err) => notify.error(err) },
        );
      }}
    >
      <Field label={t('titleLabel')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('titlePlaceholder')} />}</Field>
      <Field label={t('due')}>{(id) => <Input id={id} type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
      <Field label={t('assignee')}>
        {(id) => <Select id={id} value={assignee} onValueChange={setAssignee} options={[{ value: '_me', label: t('me') }, ...(members.data ?? []).map((m) => ({ value: m.id, label: m.name }))]} />}
      </Field>
      {due && (
        <Field label={t('reminder')}>
          {(id) => <Select id={id} value={reminder} onValueChange={setReminder} options={REMINDERS.map((r) => ({ value: r.v, label: t(`reminders.${r.v}`) }))} />}
        </Field>
      )}
      <Button type="submit" size="sm" leftIcon={<Plus size={14} />} disabled={create.isPending || !title.trim()}>{t('add')}</Button>
    </form>
  );
}

/** TASKS widget: tasks linked to this record. */
export function TasksWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.tasks');
  const target = { object, id: recordId };
  const tasks = useTasks(target);
  const members = useMembers();
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  if (tasks.error) return <Banner tone="danger">{tasks.error.message}</Banner>;
  if (!tasks.data) return <Skeleton className="h-20 w-full" />;
  const names = new Map((members.data ?? []).map((m) => [m.id, m.name]));
  return (
    <div className="flex flex-col gap-3">
      <NewTaskForm target={target} />
      {tasks.data.length === 0 ? <EmptyState title={t('empty')} /> : <ul className="flex flex-col gap-1">{tasks.data.map((x) => <TaskRow key={x.id} task={x} members={names} />)}</ul>}
    </div>
  );
}
