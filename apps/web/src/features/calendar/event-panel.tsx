'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Field, Input, Select, Switch, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAction, useList } from '@/features/email/hooks';

type Channel = { id: string; handle: string };
const RECURRENCE: Record<string, string | undefined> = { none: undefined, daily: 'FREQ=DAILY', weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY' };

/** Event-create side panel: attendees, recurrence, conferencing; invitations are sent on save. */
export default function EventPanel({ links }: { links?: { object: string; recordId: string }[] }) {
  const t = useTranslations('calendar');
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
        calendarChannelId: channelId || undefined, title, description: description || undefined, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
        attendees: attendees.split(/[,;\s]+/).filter(Boolean).map((email) => ({ email })), recurrence: RECURRENCE[recurrence], conference, links,
      }),
    { success: t('created') },
  );
  return (
    <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <Field label={t('titleField')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} required />}</Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('starts')}>{(id) => <Input id={id} type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />}</Field>
        <Field label={t('ends')}>{(id) => <Input id={id} type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} required />}</Field>
      </div>
      <Field label={t('attendees')}>{(id) => <Input id={id} value={attendees} onChange={(e) => setAttendees(e.target.value)} />}</Field>
      <Field label={t('recurrence')}>{(id) => <Select id={id} value={recurrence} onValueChange={setRecurrence} options={Object.keys(RECURRENCE).map((v) => ({ value: v, label: t(`rec.${v}`) }))} />}</Field>
      {!!channels.data?.length && <Field label={t('calendar')}>{(id) => <Select id={id} value={channelId} placeholder={t('noCalendar')} onValueChange={setChannelId} options={channels.data!.map((c) => ({ value: c.id, label: c.handle }))} />}</Field>}
      <Switch checked={conference} onCheckedChange={setConference} label={t('conference')} />
      <Field label={t('description')}>{(id) => <Textarea id={id} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
      <div className="flex justify-end"><Button type="submit" variant="primary" loading={save.isPending}>{t('save')}</Button></div>
    </form>
  );
}
