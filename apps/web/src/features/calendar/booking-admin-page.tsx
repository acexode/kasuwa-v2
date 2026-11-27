'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Switch, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAction, useList } from '@/features/email/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Page = { id: string; slug: string; title: string; duration_minutes: number; time_zone: string; is_active: boolean; host_email: string };

const WEEKDAYS = [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '17:00' }));

export function BookingAdminPage() {
  const t = useTranslations('calendar.booking');
  const { data } = useList<Page>('/booking-pages');
  const [f, setF] = useState({ slug: '', title: '', hostEmail: '', duration: '30', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const create = useAction(
    () => api.post('/booking-pages', { slug: f.slug, title: f.title, hostEmail: f.hostEmail, durationMinutes: Number(f.duration), timeZone: f.timeZone, availability: WEEKDAYS }),
    { success: t('created') },
  );
  const toggle = useAction((p: Page) => api.patch(`/booking-pages/${p.id}`, { isActive: !p.is_active }));
  const remove = useAction((id: string) => api.delete(`/booking-pages/${id}`));
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="grid gap-3 sm:grid-cols-2">
        <Field label={t('titleField')}>{(id) => <Input id={id} value={f.title} onChange={set('title')} />}</Field>
        <Field label={t('slug')}>{(id) => <Input id={id} value={f.slug} onChange={set('slug')} />}</Field>
        <Field label={t('host')}>{(id) => <Input id={id} type="email" value={f.hostEmail} onChange={set('hostEmail')} />}</Field>
        <Field label={t('duration')}>{(id) => <Input id={id} inputMode="numeric" value={f.duration} onChange={set('duration')} />}</Field>
        <p className="text-sm text-fg-muted sm:col-span-2">{t('defaultHours')}</p>
        <div className="sm:col-span-2"><Button variant="primary" loading={create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      </Card>
      {data?.map((p) => (
        <Card key={p.id} className="flex flex-wrap items-center gap-2">
          <strong>{p.title}</strong>
          <Tag color="blue">{p.duration_minutes} min</Tag>
          <a className="text-sm text-primary" href={`/book/${getTenant()}/${p.slug}`} target="_blank" rel="noreferrer">{`/book/${getTenant()}/${p.slug}`}</a>
          <Switch className="ml-auto" checked={p.is_active} onCheckedChange={() => toggle.mutate(p)} label={t('active')} />
          <Button size="sm" variant="danger" onClick={() => remove.mutate(p.id)}>{t('delete')}</Button>
        </Card>
      ))}
    </div>
  );
}
