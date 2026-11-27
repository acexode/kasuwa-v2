'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Card, Field, Input, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';

type Page = { title: string; description: string | null; durationMinutes: number; timeZone: string };
type Slot = { start: string; end: string };

/** Public booking page: no session; the guest picks a slot in their own time zone. */
export function PublicBooking({ tenant, slug }: { tenant: string; slug: string }) {
  const t = useTranslations('calendar.public');
  const [page, setPage] = useState<Page | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '' });
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `/public/booking/${encodeURIComponent(tenant)}/${encodeURIComponent(slug)}`;
  const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  useEffect(() => {
    void (async () => {
      try {
        setPage((await api.get<{ data: Page }>(base)).data);
        setSlots((await api.get<{ data: Slot[] }>(`${base}/slots`)).data);
      } catch {
        setError(t('notFound'));
      }
    })();
  }, [base, t]);

  const book = async () => {
    setBusy(true);
    try {
      await api.post(`${base}/book`, { name: form.name, email: form.email, startsAt: chosen });
      setDone(true);
    } catch (e) {
      setError((e as { status?: number }).status === 409 ? t('taken') : t('failed'));
      setChosen(null);
      setSlots((await api.get<{ data: Slot[] }>(`${base}/slots`)).data);
    } finally {
      setBusy(false);
    }
  };

  if (error && !page) return <main className="p-10 text-center">{error}</main>;
  if (!page) return <main className="mx-auto max-w-xl p-6"><Skeleton className="h-40" /></main>;
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">{page.title}</h1>
      {page.description && <p className="text-base text-fg-muted">{page.description}</p>}
      <p className="text-sm text-fg-muted">{t('duration', { minutes: page.durationMinutes })}</p>
      {done ? (
        <Card role="status">{t('confirmed')}</Card>
      ) : (
        <>
          {error && <p role="alert" className="text-danger">{error}</p>}
          <ul className="grid grid-cols-2 gap-2" aria-label={t('slots')}>
            {slots.slice(0, 40).map((s) => (
              <li key={s.start}><Button className="w-full" variant={chosen === s.start ? 'primary' : 'secondary'} aria-pressed={chosen === s.start} onClick={() => setChosen(s.start)}>{fmt.format(new Date(s.start))}</Button></li>
            ))}
          </ul>
          {!slots.length && <p>{t('noSlots')}</p>}
          {chosen && (
            <Card className="flex flex-col gap-3">
              <Field label={t('name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
              <Field label={t('email')}>{(id) => <Input id={id} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
              <Button variant="primary" loading={busy} disabled={!form.name || !form.email} onClick={() => void book()}>{t('book')}</Button>
            </Card>
          )}
        </>
      )}
    </main>
  );
}
