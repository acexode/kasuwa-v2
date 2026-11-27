'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tabs, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { countdown, priorityColor, statusColor, TICKET_PRIORITIES, useServiceAction, useServiceQuery, type Ticket } from './hooks';

type FilterKey = 'open' | 'mine' | 'unassigned' | 'breached' | 'solved' | 'all';

/** Filter DSL for each tab. Kept next to the page so the tab list and the query cannot drift apart. */
export function filterFor(key: FilterKey, memberId: string | null): Record<string, unknown> {
  const open = { status: { in: ['new', 'open', 'pending', 'on_hold'] } };
  switch (key) {
    case 'open': return open;
    case 'mine': return { and: [open, { assigneeId: { eq: memberId ?? '00000000-0000-0000-0000-000000000000' } }] };
    case 'unassigned': return { and: [open, { assigneeId: { isEmpty: true } }] };
    case 'breached': return { and: [open, { slaBreached: { eq: true } }] };
    case 'solved': return { status: { in: ['solved', 'closed'] } };
    default: return {};
  }
}

function TicketTable({ filterKey }: { filterKey: FilterKey }) {
  const t = useTranslations('service');
  const { tenant } = useParams<{ tenant: string }>();
  const auth = useAuth();
  const memberId = (auth as unknown as { memberId?: string | null }).memberId ?? null;
  const filter = encodeURIComponent(JSON.stringify(filterFor(filterKey, memberId)));
  const q = useServiceQuery<Ticket[]>(`/records/ticket?filter=${filter}&sort=createdAt:desc&limit=100`, filterKey);
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (!q.data?.length) return <p className="p-4 text-fg-muted">{t('empty')}</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-fg-muted">
        <tr><th className="p-2">#</th><th className="p-2">{t('columns.subject')}</th><th className="p-2">{t('columns.status')}</th><th className="p-2">{t('columns.priority')}</th><th className="p-2">{t('columns.due')}</th></tr>
      </thead>
      <tbody>
        {q.data.map((tk) => {
          const due = ['solved', 'closed'].includes(tk.status) ? null : countdown(tk.resolutionDueAt);
          return (
            <tr key={tk.id} className="border-t border-border">
              <td className="p-2 text-fg-muted">{tk.number}</td>
              <td className="p-2"><Link className="font-medium hover:underline" href={`/${tenant}/service/${tk.id}`}>{tk.subject}</Link></td>
              <td className="p-2"><Tag color={statusColor(tk.status)}>{t(`status.${tk.status}`)}</Tag></td>
              <td className="p-2"><Tag color={priorityColor(tk.priority)}>{t(`priority.${tk.priority}`)}</Tag></td>
              <td className="p-2">{tk.slaBreached ? <Tag color="red">{t('breached')}</Tag> : due ? <span className={due.overdue ? 'text-danger' : ''}>{due.overdue ? t('overdue', { time: due.label }) : due.label}</span> : '–'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function NewTicket({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useTranslations('service.create');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState('');
  const [priority, setPriority] = useState('normal');
  const create = useServiceAction(
    () => api.post<{ data: Ticket }>('/tickets', { subject, description: description || undefined, requesterEmail: email || undefined, priority }),
    { success: t('created'), onDone: (r) => { setSubject(''); setDescription(''); setEmail(''); onCreated(r.data.id); } },
  );
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('title')}</h2>
      <Field label={t('subject')}>{(id) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
      <Field label={t('requesterEmail')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
      <Field label={t('priority')}>{(id) => <Select id={id} value={priority} onValueChange={setPriority} options={TICKET_PRIORITIES.map((p) => ({ value: p, label: p }))} />}</Field>
      <Field label={t('description')}>{(id) => <Textarea id={id} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
      <div><Button variant="primary" disabled={!subject.trim() || create.isPending} onClick={() => create.mutate(undefined)}>{t('submit')}</Button></div>
    </Card>
  );
}

export function TicketsPage() {
  const t = useTranslations('service');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const [creating, setCreating] = useState(false);
  const keys: FilterKey[] = ['open', 'mine', 'unassigned', 'breached', 'solved', 'all'];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <span className="ml-auto flex gap-2">
          <Link href={`/${tenant}/service/admin`}><Button variant="ghost">{t('admin.title')}</Button></Link>
          <Button variant="primary" onClick={() => setCreating((v) => !v)}>{t('new')}</Button>
        </span>
      </div>
      {creating && <NewTicket onCreated={(id) => router.push(`/${tenant}/service/${id}`)} />}
      <Tabs items={keys.map((k) => ({ value: k, label: t(`filters.${k}`), content: <TicketTable filterKey={k} /> }))} />
    </div>
  );
}
