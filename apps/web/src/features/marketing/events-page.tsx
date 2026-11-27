'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { MarketingFrame } from './chrome';
import { useMk, useMkAction, useRecords } from './hooks';

type Event = { id: string; name: string; kind: 'in_person' | 'online'; status: string; startsAt: string | null; capacity: number | null; formId: string | null };
type Reg = { id: string; email: string; fullName: string; status: string; checkedInAt: string | null };
type Stats = { registered: number; attended: number; noShow: number; cancelled: number; capacity: number | null; attendanceRate: number };

function Attendance({ id }: { id: string }) {
  const t = useTranslations('marketing');
  const regs = useMk<Reg[]>(`/marketing/events/${id}/registrations`);
  const stats = useMk<Stats>(`/marketing/events/${id}/stats`);
  const checkIn = useMkAction((rid: string) => api.post(`/marketing/registrations/${rid}/check-in`), { success: t('events.checkedIn') });
  const close = useMkAction(() => api.post(`/marketing/events/${id}/close-out`), { success: t('events.closedOut') });
  return (
    <div className="flex flex-col gap-2 text-sm">
      {stats.data && <p>{t('events.stats', { registered: stats.data.registered, attended: stats.data.attended, noShow: stats.data.noShow, rate: stats.data.attendanceRate })}{stats.data.capacity ? ` · ${t('events.capacityLeft', { left: Math.max(0, stats.data.capacity - stats.data.registered) })}` : ''}</p>}
      {regs.isLoading ? <Skeleton className="h-8" /> : !regs.data?.length ? <p className="text-fg-muted">{t('events.noRegistrations')}</p> : (
        <ul className="flex flex-col gap-1">{regs.data.map((r) => (
          <li key={r.id} className="flex items-center gap-2">
            <span>{r.fullName || r.email}</span><span className="text-fg-muted">{r.email}</span><Tag color={r.status === 'attended' ? 'green' : r.status === 'no_show' ? 'orange' : 'blue'}>{t(`events.regStatus.${r.status}`)}</Tag>
            {r.status === 'registered' && <Button size="sm" className="ml-auto" onClick={() => checkIn.mutate(r.id)}>{t('events.checkIn')}</Button>}
          </li>
        ))}</ul>
      )}
      <div><Button size="sm" variant="ghost" onClick={() => close.mutate(undefined)}>{t('events.closeOut')}</Button></div>
    </div>
  );
}

export function EventsPage() {
  const t = useTranslations('marketing');
  const events = useRecords<Event>('marketingEvent');
  const forms = useRecords<{ name: string; status: string; settings: Record<string, unknown> | null }>('marketingForm');
  const [name, setName] = useState('');
  const [kind, setKind] = useState('in_person');
  const [startsAt, setStartsAt] = useState('');
  const [capacity, setCapacity] = useState('');
  const [place, setPlace] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const create = useMkAction(() => api.post('/records/marketingEvent', { name, kind, status: 'open', startsAt: startsAt ? new Date(startsAt).toISOString() : undefined, capacity: capacity ? Number(capacity) : undefined, ...(kind === 'online' ? { joinUrl: place } : { location: place }) }), { success: t('events.created'), onDone: () => { setName(''); setPlace(''); } });
  // Registration is a form: the form carries the event id, and the event points back at the form.
  const link = useMkAction(async ({ id, formId }: { id: string; formId: string }) => {
    const form = forms.data?.find((f) => f.id === formId);
    await api.patch(`/records/marketingForm/${formId}`, { settings: { ...(form?.settings ?? {}), eventId: id } });
    await api.patch(`/records/marketingEvent/${id}`, { formId });
  }, { success: t('events.formLinked') });
  return (
    <MarketingFrame title={t('events.title')} section="events">
      <p className="text-sm text-fg-muted">{t('events.intro')}</p>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('events.new')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('events.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('events.kind')}>{(id) => <Select id={id} value={kind} onValueChange={setKind} options={[{ value: 'in_person', label: t('events.inPerson') }, { value: 'online', label: t('events.online') }]} />}</Field>
          <Field label={t('events.startsAt')}>{(id) => <Input id={id} type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />}</Field>
          <Field label={kind === 'online' ? t('events.joinUrl') : t('events.location')}>{(id) => <Input id={id} value={place} onChange={(e) => setPlace(e.target.value)} />}</Field>
          <Field label={t('events.capacity')}>{(id) => <Input id={id} type="number" min={1} value={capacity} onChange={(e) => setCapacity(e.target.value)} />}</Field>
        </div>
        <p className="text-xs text-fg-muted">{t('events.formNote')}</p>
        <div><Button variant="primary" disabled={!name.trim()} onClick={() => create.mutate(undefined)}>{t('events.create')}</Button></div>
      </Card>
      {events.isLoading ? <Skeleton className="h-24" /> : events.data?.map((e) => (
        <Card key={e.id} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{e.name}</strong><Tag color={e.kind === 'online' ? 'purple' : 'blue'}>{t(e.kind === 'online' ? 'events.online' : 'events.inPerson')}</Tag><Tag>{t(`events.status.${e.status}`)}</Tag>
            {e.startsAt && <span className="text-sm text-fg-muted">{new Date(e.startsAt).toLocaleString()}</span>}
            <span className="ml-auto flex items-center gap-2">
              {!e.formId && <Select aria-label={t('events.linkForm')} placeholder={t('events.linkForm')} onValueChange={(formId) => link.mutate({ id: e.id, formId })} options={(forms.data ?? []).filter((f) => f.status === 'published').map((f) => ({ value: f.id, label: f.name }))} />}
              <Button size="sm" variant="ghost" onClick={() => setOpen(open === e.id ? null : e.id)}>{t('events.attendance')}</Button>
            </span>
          </div>
          {open === e.id && <Attendance id={e.id} />}
        </Card>
      ))}
    </MarketingFrame>
  );
}
