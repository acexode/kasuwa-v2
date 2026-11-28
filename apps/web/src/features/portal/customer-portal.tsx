'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { errMessage, usePortal } from './portal-context';
import { PortalApiError } from './portal-client';

type Ticket = { id: string; number: string | null; subject: string; status: string; priority: string | null; updatedAt: string };
type Message = { id: string; author: string; fromCustomer: boolean; body: string; createdAt: string };
type TicketDetail = Ticket & { description: string | null; messages: Message[]; csatSubmitted: boolean };
type ListResp<T> = { data: T[]; meta?: { available?: boolean } };
type Article = { id: string; slug: string | null; title: string; excerpt: string };

const statusColor = (s: string) => (s === 'solved' || s === 'closed' ? 'green' : s === 'pending' || s === 'on_hold' ? 'orange' : 'blue');
const fmt = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

function Unavailable() {
  const t = useTranslations('portal.common');
  return <Banner tone="info">{t('notAvailable')}</Banner>;
}

async function readFile(f: File, token: string): Promise<string> {
  const res = await fetch('/api/v1/portal/files', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name), 'x-file-type': f.type || 'application/octet-stream' }, body: f });
  const json = (await res.json()) as { data?: { fileId: string }; detail?: string };
  if (!res.ok || !json.data) throw new PortalApiError(res.status, 'Upload failed', json.detail ?? 'Upload failed');
  return json.data.fileId;
}

function Tickets() {
  const t = useTranslations('portal.tickets');
  const p = usePortal();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'tickets', status], queryFn: () => p.get<ListResp<Ticket>>(`/portal/tickets${status ? `?status=${status}` : ''}`) });
  const create = useMutation({
    mutationFn: async () => {
      const fileIds = await Promise.all(files.map((f) => readFile(f, p.token)));
      return p.send('POST', '/portal/tickets', { subject, description, fileIds });
    },
    onSuccess: () => {
      setOpen(false); setSubject(''); setDescription(''); setFiles([]); setError(null);
      void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, 'tickets'] });
    },
    onError: (e) => setError(errMessage(e, t('failed'))),
  });
  if (list.isLoading) return <Skeleton className="h-40" />;
  if (list.data?.meta?.available === false) return <Unavailable />;
  const rows = list.data?.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <div className="ml-auto flex gap-2">
          <Select value={status} onValueChange={setStatus} placeholder={t('allStatuses')} options={[{ value: '', label: t('allStatuses') }, ...['new', 'open', 'pending', 'solved', 'closed'].map((s) => ({ value: s, label: t(`status.${s}`) }))]} />
          {p.can('tickets.create') && <Button variant="primary" onClick={() => setOpen(!open)}>{t('new')}</Button>}
        </div>
      </div>
      {open && (
        <Card className="flex flex-col gap-3">
          {error && <Banner tone="danger">{error}</Banner>}
          <Field label={t('subject')}>{(id) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
          <Field label={t('description')}>{(id) => <Textarea id={id} rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
          <Field label={t('attachments')} hint={t('attachmentsHint')}>{(id) => <input id={id} type="file" multiple onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 10))} />}</Field>
          <Button variant="primary" loading={create.isPending} disabled={subject.length < 3 || !description} onClick={() => create.mutate()}>{t('submit')}</Button>
        </Card>
      )}
      {!rows.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col border-t border-ring bg-surface md:overflow-hidden md:rounded-xl md:border md:border-ring">
          {rows.map((r) => (
            <li key={r.id} className="border-b border-ring last:border-b-0">
              <Link href={p.href(`/tickets/${r.id}`)} className="flex flex-col gap-1.5 px-4 py-3.5 hover:bg-surface-sunken">
                <span className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11.5px] text-slate">{r.number}</span>
                  <Tag color={statusColor(r.status)}>{t(`status.${r.status}`)}</Tag>
                </span>
                <span className="text-base font-semibold leading-snug">{r.subject}</span>
                <span className="text-[12.5px] text-slate">{fmt(r.updatedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TicketPage({ id }: { id: string }) {
  const t = useTranslations('portal.tickets');
  const p = usePortal();
  const qc = useQueryClient();
  const key = ['portal', p.tenant, p.portal, 'ticket', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await p.get<{ data: TicketDetail }>(`/portal/tickets/${id}`)).data, retry: false });
  const [body, setBody] = useState('');
  const [score, setScore] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const reply = useMutation({
    mutationFn: () => p.send('POST', `/portal/tickets/${id}/replies`, { body }),
    onSuccess: () => { setBody(''); setError(null); void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => setError(errMessage(e, t('failed'))),
  });
  const rate = useMutation({
    mutationFn: (s: number) => p.send('POST', `/portal/tickets/${id}/csat`, { score: s }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (e) => setError(errMessage(e, t('failed'))),
  });
  if (q.isLoading) return <Skeleton className="h-48" />;
  if (!q.data) return <EmptyState title={t('notFound')} />;
  const tk = q.data;
  const solved = tk.status === 'solved' || tk.status === 'closed';
  return (
    <div className="flex flex-col gap-4">
      <Link href={p.href('/tickets')} className="text-sm text-fg-muted">{t('back')}</Link>
      <div className="flex items-center gap-2"><h1 className="text-xl font-semibold">{tk.subject}</h1><Tag color={statusColor(tk.status)}>{t(`status.${tk.status}`)}</Tag></div>
      {tk.description && <Card className="whitespace-pre-wrap">{tk.description}</Card>}
      <ul className="flex flex-col gap-2" aria-label={t('conversation')}>
        {tk.messages.map((m) => (
          <li key={m.id}><Card className={m.fromCustomer ? 'bg-primary-subtle' : ''}><div className="mb-1 flex gap-2 text-sm text-fg-muted"><span>{m.author}</span><span>{fmt(m.createdAt)}</span></div><p className="whitespace-pre-wrap">{m.body}</p></Card></li>
        ))}
      </ul>
      {error && <Banner tone="danger">{error}</Banner>}
      {p.can('tickets.reply') && !tk.status.includes('closed') && (
        <Card className="flex flex-col gap-2">
          <Field label={t('yourReply')}>{(fid) => <Textarea id={fid} rows={4} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
          <Button variant="primary" loading={reply.isPending} disabled={!body.trim()} onClick={() => reply.mutate()}>{t('send')}</Button>
        </Card>
      )}
      {solved && p.can('csat.submit') && !tk.csatSubmitted && (
        <Card className="flex flex-col gap-2">
          <p className="font-medium">{t('rate')}</p>
          <div className="flex gap-1" role="radiogroup" aria-label={t('rate')}>
            {[1, 2, 3, 4, 5].map((s) => <Button key={s} size="sm" variant={score === s ? 'primary' : 'secondary'} role="radio" aria-checked={score === s} onClick={() => setScore(s)}>{s}</Button>)}
          </div>
          <Button variant="primary" disabled={!score} loading={rate.isPending} onClick={() => rate.mutate(score)}>{t('sendRating')}</Button>
        </Card>
      )}
      {tk.csatSubmitted && <Banner tone="success">{t('thanksRating')}</Banner>}
    </div>
  );
}

function Help({ article }: { article?: string }) {
  const t = useTranslations('portal.help');
  const p = usePortal();
  const [q, setQ] = useState('');
  const [question, setQuestion] = useState('');
  const [submitted, setSubmitted] = useState('');
  const search = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'kb', submitted], enabled: submitted.length > 1 && !article, queryFn: () => p.get<ListResp<Article>>(`/portal/kb/search?q=${encodeURIComponent(submitted)}`) });
  const art = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'article', article], enabled: !!article, retry: false, queryFn: async () => (await p.get<{ data: Article & { body: string } }>(`/portal/kb/articles/${encodeURIComponent(article!)}`)).data });
  const bot = useMutation({ mutationFn: () => p.send<{ data: { answer: string; citations: { articleId: string; title: string; slug: string | null }[] } }>('POST', '/portal/answer-bot', { question }) });
  if (article) {
    return art.isLoading ? <Skeleton className="h-48" /> : art.data ? (
      <article className="flex flex-col gap-3"><Link href={p.href('/help')} className="text-sm text-fg-muted">{t('back')}</Link><h1 className="text-xl font-semibold">{art.data.title}</h1><div className="whitespace-pre-wrap">{art.data.body}</div></article>
    ) : <EmptyState title={t('articleMissing')} />;
  }
  const unavailable = search.data?.meta?.available === false;
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSubmitted(q.trim()); }} role="search">
          <Input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button variant="primary" type="submit">{t('searchButton')}</Button>
        </form>
        {unavailable && <Unavailable />}
        <ul className="flex flex-col gap-2">
          {search.data?.data.map((a) => (
            <li key={a.id}><Link href={p.href(`/help/${a.slug ?? a.id}`)}><Card className="hover:bg-surface-hover"><p className="font-medium">{a.title}</p><p className="text-sm text-fg-muted">{a.excerpt}</p></Card></Link></li>
          ))}
        </ul>
        {search.data && !unavailable && !search.data.data.length && <p className="text-fg-muted">{t('noResults')}</p>}
      </section>
      {p.can('answerbot.use') && (
        <Card className="flex flex-col gap-2">
          <h2 className="font-semibold">{t('askTitle')}</h2>
          <Textarea aria-label={t('askTitle')} rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} />
          <Button variant="secondary" loading={bot.isPending} disabled={question.trim().length < 3} onClick={() => bot.mutate()}>{t('ask')}</Button>
          {bot.error && <Banner tone="info">{(bot.error as PortalApiError).status === 503 ? t('botUnavailable') : errMessage(bot.error, t('botFailed'))}</Banner>}
          {bot.data && (
            <div role="status" className="flex flex-col gap-2">
              <p className="whitespace-pre-wrap">{bot.data.data.answer}</p>
              {bot.data.data.citations.length > 0 && <p className="text-sm text-fg-muted">{t('sources')}: {bot.data.data.citations.map((c) => <Link key={c.articleId} className="underline" href={p.href(`/help/${c.slug ?? c.articleId}`)}>{c.title}</Link>)}</p>}
              <Link href={p.href('/tickets')} className="text-sm underline">{t('stillStuck')}</Link>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

export function CustomerPortal({ path }: { path: string[] }) {
  const t = useTranslations('portal.home');
  const p = usePortal();
  const [a, b] = path;
  if (a === 'tickets' && b) return <TicketPage id={b} />;
  if (a === 'tickets') return <Tickets />;
  if (a === 'help') return <Help article={b} />;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('welcome', { name: p.me.name || p.me.email })}</h1>
      {p.info.branding.welcome && <p className="text-fg-muted">{p.info.branding.welcome}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {p.can('tickets.read') && <Link href={p.href('/tickets')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('myTickets')}</p><p className="text-sm text-fg-muted">{t('myTicketsHint')}</p></Card></Link>}
        {p.can('kb.read') && <Link href={p.href('/help')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('help')}</p><p className="text-sm text-fg-muted">{t('helpHint')}</p></Card></Link>}
        {p.can('community.read') && <Link href={p.href('/community')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('community')}</p><p className="text-sm text-fg-muted">{t('communityHint')}</p></Card></Link>}
      </div>
    </div>
  );
}
