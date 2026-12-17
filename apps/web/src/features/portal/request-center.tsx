'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { ArrowUpIcon, Banner, Button, ChevronLeftIcon, CloseIcon, EmptyState, Field, ImageIcon, Input, Skeleton, Textarea } from '@kasuwa/ui';
import { errMessage, usePortal } from './portal-context';
import { PortalApiError } from './portal-client';
import { monoId, Pill, tabClass } from './portal-ui';

type Ticket = { id: string; number: string | null; subject: string; status: string; priority: string | null; updatedAt: string };
type Message = { id: string; author: string; fromCustomer: boolean; body: string; createdAt: string };
type TicketDetail = Ticket & { description: string | null; messages: Message[]; csatSubmitted: boolean };
export type ListResp<T> = { data: T[]; meta?: { available?: boolean } };

const isClosed = (s: string) => s === 'solved' || s === 'closed';
const tone = (s: string): 'green' | 'gray' | 'amber' | 'brand' => (s === 'solved' ? 'green' : s === 'closed' ? 'gray' : s === 'pending' || s === 'on_hold' ? 'amber' : 'brand');
const day = (iso: string) => userDateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(iso));
const clock = (iso: string) => userDateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function Unavailable() {
  const t = useTranslations('portal.common');
  return <Banner tone="info">{t('notAvailable')}</Banner>;
}

async function readFile(f: File, token: string): Promise<string> {
  const res = await fetch('/api/v1/portal/files', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name), 'x-file-type': f.type || 'application/octet-stream' }, body: f });
  const json = (await res.json()) as { data?: { fileId: string }; detail?: string };
  if (!res.ok || !json.data) throw new PortalApiError(res.status, 'Upload failed', json.detail ?? 'Upload failed');
  return json.data.fileId;
}

/** Requests list: Open / Closed tabs, one row per ticket, the open one marked with a tenant-coloured edge. */
function RequestList({ activeId }: { activeId?: string }) {
  const t = useTranslations('portal.tickets');
  const p = usePortal();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const list = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'tickets', ''], queryFn: () => p.get<ListResp<Ticket>>('/portal/tickets') });
  if (list.isLoading) return <div className="p-4"><Skeleton className="h-40" /></div>;
  if (list.data?.meta?.available === false) return <div className="p-4"><Unavailable /></div>;
  const all = list.data?.data ?? [];
  const openRows = all.filter((r) => !isClosed(r.status));
  const closedRows = all.filter((r) => isClosed(r.status));
  const rows = all;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-4 pb-1 pt-4 md:px-5 md:pb-3 md:pt-5">
        <h1 className="text-[22px] font-semibold leading-tight">{t('heading')}</h1>
        {p.can('tickets.create') && <Link href={p.href('/tickets/new')} className="hidden h-10 items-center rounded-xl bg-[var(--t-brand)] px-4 text-[15.5px] font-semibold text-[var(--t-brand-ink)] md:flex">{t('newRequest')}</Link>}
      </div>
      <div role="tablist" className="flex gap-[18px] border-b border-ring px-4 md:hidden">
        {(['open', 'closed'] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={tabClass(tab === k, 'h-10')}>{t(`tabs.${k}`, { n: k === 'open' ? openRows.length : closedRows.length })}</button>
        ))}
      </div>
      {!rows.length ? <div className="p-4"><EmptyState title={t('empty')} /></div> : (
        <ul className="flex-1 overflow-auto">
          {rows.map((r) => {
            const on = r.id === activeId;
            return (
              <li key={r.id} className={isClosed(r.status) === (tab === 'open') ? 'hidden md:block' : ''}>
                <Link href={p.href(`/tickets/${r.id}`)} aria-current={on ? 'true' : undefined} className={`flex flex-col gap-1.5 border-b border-ring px-4 py-3.5 md:px-5 ${on ? 'bg-[var(--t-brand-tint)] shadow-[inset_3px_0_0_var(--t-brand)]' : 'hover:bg-surface-sunken'}`}>
                  <span className="flex items-center gap-2">
                    <span className={monoId}>{r.number}</span>
                    <span className="ms-auto"><Pill tone={tone(r.status)}>{t(`status.${r.status}`)}</Pill></span>
                  </span>
                  <span className={`text-base leading-[1.35] ${r.status === 'pending' || on ? 'font-semibold' : 'font-medium'}`}>{r.subject}</span>
                  <span className="text-[13px] text-slate">{t('updated', { when: day(r.updatedAt) })}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ThreadHeader({ title, number, status, onBack, backLabel, backHref }: { title: string; number?: string | null; status?: ReactNode; onBack?: () => void; backLabel: string; backHref?: string }) {
  const back = 'flex size-10 flex-none items-center justify-center text-slate-strong';
  return (
    <header className="flex h-14 flex-none items-center gap-1.5 border-b border-ring px-2 md:px-4">
      {backHref ? <Link href={backHref} aria-label={backLabel} className={back}><ChevronLeftIcon size={20} aria-hidden /></Link> : <button type="button" aria-label={backLabel} onClick={onBack} className={back}><ChevronLeftIcon size={20} aria-hidden /></button>}
      <span className="flex min-w-0 flex-col"><span className="truncate text-[15px] font-semibold">{title}</span>{number && <span className="font-mono text-[11.5px] text-slate">{number}</span>}</span>
      {status && <span className="ms-auto flex-none">{status}</span>}
    </header>
  );
}

function Bubble({ mine, who, children }: { mine: boolean; who: string; children: ReactNode }) {
  return (
    <div className={`flex max-w-[85%] flex-col gap-[3px] md:max-w-[70%] ${mine ? 'self-end' : 'self-start'}`}>
      <span className={`text-xs text-slate ${mine ? 'text-end' : ''}`}>{who}</span>
      <div className={`whitespace-pre-wrap py-0.5 ps-3 text-[15px] leading-[1.55] ${mine ? 'shadow-[inset_2px_0_0_var(--t-brand-edge)]' : 'shadow-[inset_2px_0_0_var(--k-ring-control)]'}`}>{children}</div>
    </div>
  );
}

function NewRequest() {
  const router = useRouter();
  const t = useTranslations('portal.tickets');
  const p = usePortal();
  const qc = useQueryClient();
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: async () => {
      const fileIds = await Promise.all(files.map((f) => readFile(f, p.token)));
      return p.send('POST', '/portal/tickets', { subject, description, fileIds });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, 'tickets'] });
      router.push(p.href('/tickets'));
    },
    onError: (e) => setError(errMessage(e, t('failed'))),
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ThreadHeader title={t('newRequest')} backHref={p.href('/tickets')} backLabel={t('back')} />
      <div className="flex flex-col gap-3 p-4 md:p-6">
        {error && <Banner tone="danger">{error}</Banner>}
        <Field label={t('subject')}>{(id) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
        <Field label={t('description')}>{(id) => <Textarea id={id} rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        <Field label={t('attachments')} hint={t('attachmentsHint')}>{(id) => <input id={id} type="file" multiple onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 10))} />}</Field>
        <button type="button" disabled={subject.length < 3 || !description || create.isPending} onClick={() => create.mutate()} className="flex h-12 items-center justify-center rounded-xl bg-[var(--t-brand)] text-[15.5px] font-semibold text-[var(--t-brand-ink)] disabled:opacity-50 md:self-start md:px-6">{t('submit')}</button>
      </div>
    </div>
  );
}

function TicketThread({ id }: { id: string }) {
  const t = useTranslations('portal.tickets');
  const p = usePortal();
  const qc = useQueryClient();
  const key = ['portal', p.tenant, p.portal, 'ticket', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await p.get<{ data: TicketDetail }>(`/portal/tickets/${id}`)).data, retry: false });
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [score, setScore] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const reply = useMutation({
    mutationFn: async () => {
      const fileIds = await Promise.all(files.map((f) => readFile(f, p.token)));
      return p.send('POST', `/portal/tickets/${id}/replies`, { body, fileIds });
    },
    onSuccess: () => {
      setBody(''); setFiles([]); setError(null);
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, 'tickets'] });
    },
    onError: (e) => setError(errMessage(e, t('failed'))),
  });
  const rate = useMutation({
    mutationFn: (s: number) => p.send('POST', `/portal/tickets/${id}/csat`, { score: s }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (e) => setError(errMessage(e, t('failed'))),
  });
  if (q.isLoading) return <div className="p-4"><Skeleton className="h-48" /></div>;
  if (!q.data) return <div className="p-4"><EmptyState title={t('notFound')} /></div>;
  const tk = q.data;
  const solved = isClosed(tk.status);
  // Creating a ticket also stores the description as its first message; show it once.
  const descriptionInThread = tk.messages.some((m) => m.fromCustomer && m.body.trim() === (tk.description ?? '').trim());
  const who = (m: Message) => `${m.fromCustomer ? t('you') : m.author} · ${clock(m.createdAt)}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ThreadHeader title={tk.subject} number={tk.number} status={<Pill tone={tone(tk.status)}>{t(`status.${tk.status}`)}</Pill>} backLabel={t('back')} backHref={p.href('/tickets')} />
      <ul aria-label={t('conversation')} className="flex min-h-[320px] flex-1 flex-col justify-end gap-3.5 overflow-auto px-4 py-5">
        {tk.description && !descriptionInThread && <li className="flex flex-col"><Bubble mine who={`${t('you')} · ${clock(tk.messages[0]?.createdAt ?? tk.updatedAt)}`}>{tk.description}</Bubble></li>}
        {tk.messages.map((m) => <li key={m.id} className="flex flex-col"><Bubble mine={m.fromCustomer} who={who(m)}>{m.body}</Bubble></li>)}
      </ul>
      {error && <div className="px-4 pb-2"><Banner tone="danger">{error}</Banner></div>}
      {solved && p.can('csat.submit') && !tk.csatSubmitted && (
        <div className="flex flex-col gap-2 border-t border-ring px-4 py-3">
          <p className="text-sm font-medium">{t('rate')}</p>
          <div className="flex gap-1" role="radiogroup" aria-label={t('rate')}>
            {[1, 2, 3, 4, 5].map((s) => <Button key={s} size="sm" variant={score === s ? 'primary' : 'secondary'} role="radio" aria-checked={score === s} onClick={() => setScore(s)}>{s}</Button>)}
          </div>
          <Button variant="primary" disabled={!score} loading={rate.isPending} onClick={() => rate.mutate(score)}>{t('sendRating')}</Button>
        </div>
      )}
      {tk.csatSubmitted && <div className="px-4 pb-2"><Banner tone="success">{t('thanksRating')}</Banner></div>}
      {p.can('tickets.reply') && tk.status !== 'closed' && (
        <div className="flex flex-none flex-col gap-2 border-t border-ring px-3 pb-3.5 pt-2.5">
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {files.map((f, i) => (
                <li key={`${f.name}${i}`} className="flex h-10 items-center gap-2.5 rounded-lg px-2 text-[13.5px] ring-1 ring-ring">
                  <ImageIcon size={15} aria-hidden /><span className="max-w-48 truncate">{f.name}</span>
                  <button type="button" aria-label={t('removeFile')} onClick={() => setFiles(files.filter((_, j) => j !== i))} className="text-slate"><CloseIcon size={12} aria-hidden /></button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-end gap-2">
            <input ref={pick} type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => setFiles([...files, ...(e.target.files ?? [])].slice(0, 10))} />
            <button type="button" aria-label={t('addPhotos')} onClick={() => pick.current?.click()} className="flex size-11 flex-none items-center justify-center rounded-[10px] border border-ring-control bg-surface text-slate-strong"><ImageIcon size={18} aria-hidden /></button>
            <Textarea aria-label={t('yourReply')} rows={1} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('writeReply')} className="min-h-11 flex-1 resize-none px-3 py-[11px] text-[15px]" />
            <button type="button" aria-label={t('send')} disabled={!body.trim() || reply.isPending} onClick={() => reply.mutate()} className="flex size-11 flex-none items-center justify-center rounded-[10px] bg-[var(--t-brand)] text-[var(--t-brand-ink)] disabled:opacity-50"><ArrowUpIcon size={18} aria-hidden /></button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Customer requests: list beside the thread from md up; one pane at a time on a phone. */
export function RequestCenter({ id }: { id?: string }) {
  const t = useTranslations('portal.tickets');
  const creating = id === 'new';
  const showThread = !!id;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] md:grid-cols-[400px_minmax(0,1fr)]">
      <div className={`min-h-0 min-w-0 flex-col border-ring md:flex md:border-e ${showThread ? 'hidden' : 'flex'}`}><RequestList activeId={id} /></div>
      <div className={`min-h-0 min-w-0 flex-col md:flex ${showThread ? 'flex' : 'hidden'}`}>
        {creating ? <NewRequest /> : id ? <TicketThread id={id} /> : <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate">{t('pick')}</div>}
      </div>
    </div>
  );
}
