'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, DateTimePicker, Field, Input, Select, Switch, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useAction, useList } from '@/features/email/hooks';
import { closeSidePanel } from '@/shell/registry/side-panels';

type Channel = { id: string; handle: string };
const RECURRENCE: Record<string, string | undefined> = { none: undefined, daily: 'FREQ=DAILY', weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY' };

/** Event-create side panel: attendees, recurrence, conferencing; invitations are sent on save. */
export default function EventPanel({ links }: { links?: { object: string; recordId: string }[] }) {
  const t = useTranslations('calendar');
  const fmt = useFormat();
  const channels = useList<Channel>('/calendar/channels');
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [attendees, setAttendees] = useState('');
  const [description, setDescription] = useState('');
  const [recurrence, setRecurrence] = useState('none');
  const [conference, setConference] = useState(false);
  const [channelId, setChannelId] = useState('');
  const save = useAction(
    () =>
      api.post('/calendar/events', {
        calendarChannelId: channelId || undefined, title, description: description || undefined, startsAt: start, endsAt: end,
        attendees: attendees.split(/[,;\s]+/).filter(Boolean).map((email) => ({ email })), recurrence: RECURRENCE[recurrence], conference, links,
      }),
    { success: t('created'), onDone: () => closeSidePanel() },
  );
  const endBeforeStart = !!start && !!end && new Date(end).getTime() <= new Date(start).getTime();
  return (
    <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <Field label={t('titleField')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} required />}</Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('starts')}>{(id) => <DateTimePicker id={id} value={start || null} onValueChange={(v) => { setStart(v ?? ''); /* keep the end after the start: default to an hour later */ if (v && (!end || new Date(end).getTime() <= new Date(v).getTime())) setEnd(new Date(new Date(v).getTime() + 3_600_000).toISOString()); }} locale={fmt.locale} weekStartsOn={fmt.weekStartsOn} />}</Field>
        <Field label={t('ends')} error={endBeforeStart ? t('endBeforeStart') : undefined}>{(id) => <DateTimePicker id={id} value={end || null} onValueChange={(v) => setEnd(v ?? '')} locale={fmt.locale} weekStartsOn={fmt.weekStartsOn} />}</Field>
      </div>
      <Field label={t('attendees')}>{(id) => <Input id={id} value={attendees} onChange={(e) => setAttendees(e.target.value)} />}</Field>
      <Field label={t('recurrence')}>{(id) => <Select id={id} value={recurrence} onValueChange={setRecurrence} options={Object.keys(RECURRENCE).map((v) => ({ value: v, label: t(`rec.${v}`) }))} />}</Field>
      {!!channels.data?.length && <Field label={t('calendar')}>{(id) => <Select id={id} value={channelId} placeholder={t('noCalendar')} onValueChange={setChannelId} options={channels.data!.map((c) => ({ value: c.id, label: c.handle }))} />}</Field>}
      <Switch checked={conference} onCheckedChange={setConference} label={t('conference')} />
      <Field label={t('description')}>{(id) => <Textarea id={id} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
      <div className="flex justify-end"><Button type="submit" variant="primary" loading={save.isPending} disabled={!start || !end || endBeforeStart || !title.trim()}>{t('save')}</Button></div>
    </form>
  );
}
