'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { countdown, priorityColor, statusColor, TICKET_PRIORITIES, TICKET_STATUSES, useServiceAction, useServiceQuery, type Ticket } from './hooks';

type Message = { id: string; kind: 'public' | 'internal' | 'system'; direction: string; authorName: string | null; bodyText: string; delivery: string; createdAt: string };
type Sla = { id: string; kind: string; status: string; dueAt: string; targetMinutes: number };
type Macro = { id: string; name: string };
type Hit = { articleId: string; title: string; summary: string | null };

function SlaPanel({ id }: { id: string }) {
  const t = useTranslations('service.workspace');
  const q = useServiceQuery<Sla[]>(`/tickets/${id}/sla`);
  if (!q.data?.length) return <p className="text-sm text-fg-muted">{t('slaNone')}</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {q.data.map((s) => {
        const c = s.status === 'running' ? countdown(s.dueAt) : null;
        return (
          <li key={s.id} className="flex items-center gap-2">
            <span>{t(`sla.${s.kind}`)}</span>
            <Tag color={s.status === 'breached' ? 'red' : s.status === 'met' ? 'green' : s.status === 'paused' ? 'gray' : 'blue'}>{t(`slaState.${s.status}`)}</Tag>
            {c && <span className={c.overdue ? 'text-danger' : 'text-fg-muted'}>{c.overdue ? t('overdue', { time: c.label }) : c.label}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function TicketWorkspace({ id }: { id: string }) {
  const t = useTranslations('service');
  const { tenant } = useParams<{ tenant: string }>();
  const ticket = useServiceQuery<Ticket>(`/records/ticket/${id}`);
  const thread = useServiceQuery<Message[]>(`/tickets/${id}/thread`);
  const macros = useServiceQuery<Macro[]>('/macros?active=true');
  const suggestions = useServiceQuery<Hit[]>(`/tickets/${id}/suggested-articles`);
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<'public' | 'internal'>('public');
  const [mergeInto, setMergeInto] = useState('');

  const reply = useServiceAction(() => api.post(`/tickets/${id}/reply`, { body, kind }), { onDone: () => setBody('') });
  const patch = useServiceAction((p: Record<string, unknown>) => api.patch(`/records/ticket/${id}`, p));
  const macro = useServiceAction((macroId: string) => api.post(`/tickets/${id}/macros/${macroId}`), { success: t('workspace.macroApplied') });
  const merge = useServiceAction(() => api.post(`/tickets/${id}/merge`, { intoTicketId: mergeInto }), { success: t('workspace.merged'), onDone: () => setMergeInto('') });

  if (ticket.isLoading) return <div className="p-6"><Skeleton className="h-64" /></div>;
  const tk = ticket.data;
  if (!tk) return <p className="p-6">{t('workspace.notFound')}</p>;
  const closed = tk.status === 'closed';
  return (
    <div className="mx-auto grid max-w-6xl gap-4 p-6 lg:grid-cols-[1fr_20rem]">
      <BreadcrumbSlot><Link href={`/${tenant}/service`} className="hover:underline">{t('title')}</Link> / <span className="font-medium">#{tk.number}</span></BreadcrumbSlot>
      <section className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold">#{tk.number} {tk.subject}</h1>
        <div className="flex flex-col gap-2" aria-label={t('workspace.thread')}>
          {thread.data?.map((m) => (
            <Card key={m.id} className={m.kind === 'internal' ? 'border-dashed bg-surface-muted' : m.kind === 'system' ? 'text-fg-muted' : ''}>
              <div className="mb-1 flex items-center gap-2 text-xs text-fg-muted">
                <strong>{m.authorName ?? (m.direction === 'inbound' ? t('workspace.customer') : t('workspace.agent'))}</strong>
                {m.kind === 'internal' && <Tag color="orange">{t('workspace.internal')}</Tag>}
                {m.delivery === 'failed' && <Tag color="red">{t('workspace.deliveryFailed')}</Tag>}
                <time>{new Date(m.createdAt).toLocaleString()}</time>
              </div>
              <p className="whitespace-pre-wrap text-sm">{m.bodyText}</p>
            </Card>
          ))}
        </div>
        {!closed && (
          <Card className="flex flex-col gap-2">
            <div className="flex gap-2">
              <Button size="sm" variant={kind === 'public' ? 'primary' : 'ghost'} onClick={() => setKind('public')}>{t('workspace.publicReply')}</Button>
              <Button size="sm" variant={kind === 'internal' ? 'primary' : 'ghost'} onClick={() => setKind('internal')}>{t('workspace.internalNote')}</Button>
            </div>
            <Textarea aria-label={t('workspace.compose')} rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
            <div><Button variant="primary" disabled={!body.trim() || reply.isPending} onClick={() => reply.mutate(undefined)}>{kind === 'public' ? t('workspace.send') : t('workspace.addNote')}</Button></div>
          </Card>
        )}
      </section>
      <aside className="flex flex-col gap-3">
        <Card className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Tag color={statusColor(tk.status)}>{t(`status.${tk.status}`)}</Tag>
            <Tag color={priorityColor(tk.priority)}>{t(`priority.${tk.priority}`)}</Tag>
            {tk.slaBreached && <Tag color="red">{t('breached')}</Tag>}
          </div>
          <Select aria-label={t('columns.status')} value={tk.status} disabled={closed} onValueChange={(v) => patch.mutate({ status: v })} options={TICKET_STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))} />
          <Select aria-label={t('columns.priority')} value={tk.priority} onValueChange={(v) => patch.mutate({ priority: v })} options={TICKET_PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }))} />
        </Card>
        <Card className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t('workspace.slaTitle')}</h2>
          <SlaPanel id={id} />
        </Card>
        <Card className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t('workspace.macros')}</h2>
          {macros.data?.length ? (
            <Select aria-label={t('workspace.applyMacro')} placeholder={t('workspace.applyMacro')} onValueChange={(v) => macro.mutate(v)} options={macros.data.map((m) => ({ value: m.id, label: m.name }))} disabled={closed} />
          ) : <p className="text-sm text-fg-muted">{t('workspace.noMacros')}</p>}
        </Card>
        <Card className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t('workspace.suggested')}</h2>
          {suggestions.data?.length ? (
            <ul className="flex flex-col gap-1 text-sm">{suggestions.data.map((h) => <li key={h.articleId}><Link className="hover:underline" href={`/${tenant}/objects/knowledgeArticle/${h.articleId}`}>{h.title}</Link></li>)}</ul>
          ) : <p className="text-sm text-fg-muted">{t('workspace.noSuggested')}</p>}
        </Card>
        {!closed && (
          <Card className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">{t('workspace.merge')}</h2>
            <p className="text-xs text-fg-muted">{t('workspace.mergeHint')}</p>
            <input className="h-7 rounded border border-border bg-surface px-2 text-sm" aria-label={t('workspace.mergeInto')} placeholder={t('workspace.mergeInto')} value={mergeInto} onChange={(e) => setMergeInto(e.target.value.trim())} />
            <div><Button size="sm" disabled={!/^[0-9a-f-]{36}$/i.test(mergeInto) || merge.isPending} onClick={() => merge.mutate(undefined)}>{t('workspace.mergeAction')}</Button></div>
          </Card>
        )}
      </aside>
    </div>
  );
}
