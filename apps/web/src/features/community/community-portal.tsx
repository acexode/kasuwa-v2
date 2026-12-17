'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Select, Skeleton, Tag, Textarea, PinIcon } from '@kasuwa/ui';
import { errMessage, usePortal } from '../portal/portal-context';

type Category = { id: string; name: string; description: string | null; topicCount: number };
type Topic = { id: string; title: string; body: string | null; status: string; author: string | null; isMine: boolean; isPinned: boolean; replyCount: number; upvotes: number; bestReplyId: string | null; lastActivityAt: string };
type Reply = { id: string; body: string; status: string; author: string | null; upvotes: number; isBest: boolean; voted: boolean; createdAt: string };
type TopicDetail = Topic & { voted: boolean; replies: Reply[] };

const fmt = (iso: string) => userDateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

function List() {
  const t = useTranslations('community.portal');
  const p = usePortal();
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'cats'], queryFn: async () => (await p.get<{ data: Category[] }>('/portal/community/categories')).data });
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const topics = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'topics', cat, q], queryFn: async () => (await p.get<{ data: Topic[] }>(`/portal/community/topics?${new URLSearchParams({ ...(cat ? { categoryId: cat } : {}), ...(q ? { q } : {}) })}`)).data });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ categoryId: '', title: '', body: '' });
  const create = useMutation({
    mutationFn: () => p.send('POST', '/portal/community/topics', form),
    onSuccess: () => { setOpen(false); setForm({ categoryId: '', title: '', body: '' }); void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, 'topics'] }); },
  });
  const options = (cats.data ?? []).map((c) => ({ value: c.id, label: c.name }));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <div className="ml-auto flex gap-2">
          <Input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={cat} onValueChange={setCat} placeholder={t('allCategories')} options={[{ value: '', label: t('allCategories') }, ...options]} />
          {p.can('community.post') && options.length > 0 && <Button variant="primary" onClick={() => setOpen(!open)}>{t('newTopic')}</Button>}
        </div>
      </div>
      {open && (
        <Card className="flex flex-col gap-3">
          {create.error && <Banner tone="danger">{errMessage(create.error, t('failed'))}</Banner>}
          <Field label={t('category')}>{() => <Select value={form.categoryId} onValueChange={(v) => setForm({ ...form, categoryId: v })} options={options} placeholder={t('pickCategory')} />}</Field>
          <Field label={t('topicTitle')}>{(id) => <Input id={id} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}</Field>
          <Field label={t('body')}>{(id) => <Textarea id={id} rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />}</Field>
          <Button variant="primary" loading={create.isPending} disabled={!form.categoryId || form.title.length < 5 || form.body.length < 5} onClick={() => create.mutate()}>{t('post')}</Button>
        </Card>
      )}
      {topics.isLoading ? <Skeleton className="h-40" /> : !topics.data?.length ? <EmptyState title={cats.isSuccess && options.length === 0 ? t('notOpen') : t('empty')} /> : (
        <ul className="flex flex-col gap-2">
          {topics.data.map((x) => (
            <li key={x.id}>
              <Link href={p.href(`/community/${x.id}`)}>
                <Card className="flex items-center gap-3 hover:bg-surface-hover">
                  <div className="flex-1"><p className="font-medium">{x.isPinned && <PinIcon aria-label={t('pinned')} className="mr-1 inline size-3.5" />}{x.title}</p><p className="text-sm text-fg-muted">{x.author} · {fmt(x.lastActivityAt)}</p></div>
                  {x.status === 'PENDING' && <Tag color="orange">{t('pending')}</Tag>}
                  {x.bestReplyId && <Tag color="green">{t('answered')}</Tag>}
                  <span className="text-sm text-fg-muted">{t('replies', { count: x.replyCount })}</span>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TopicPage({ id }: { id: string }) {
  const t = useTranslations('community.portal');
  const p = usePortal();
  const qc = useQueryClient();
  const key = ['portal', p.tenant, p.portal, 'topic', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await p.get<{ data: TopicDetail }>(`/portal/community/topics/${id}`)).data, retry: false });
  const [body, setBody] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const reply = useMutation({ mutationFn: () => p.send('POST', `/portal/community/topics/${id}/replies`, { body }), onSuccess: () => { setBody(''); refresh(); } });
  const act = useMutation({ mutationFn: (v: { path: string }) => p.send('POST', `/portal/community/${v.path}`, {}), onSuccess: refresh });
  if (q.isLoading) return <Skeleton className="h-48" />;
  if (!q.data) return <EmptyState title={t('notFound')} />;
  const tp = q.data;
  return (
    <div className="flex flex-col gap-4">
      <Link href={p.href('/community')} className="text-sm text-fg-muted">{t('back')}</Link>
      <Card className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">{tp.title}</h1>
        <p className="text-sm text-fg-muted">{tp.author} · {fmt(tp.lastActivityAt)}</p>
        <p className="whitespace-pre-wrap">{tp.body}</p>
        <div className="flex gap-2">
          <Button size="sm" variant={tp.voted ? 'primary' : 'secondary'} aria-pressed={tp.voted} onClick={() => act.mutate({ path: `topics/${id}/vote` })}>{t('upvote', { count: tp.upvotes })}</Button>
          {!tp.isMine && <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: `topics/${id}/flag` })}>{t('report')}</Button>}
        </div>
      </Card>
      <ul className="flex flex-col gap-2" aria-label={t('repliesLabel')}>
        {tp.replies.map((r) => (
          <li key={r.id}>
            <Card className={r.isBest ? 'border-primary' : ''}>
              <div className="mb-1 flex items-center gap-2 text-sm text-fg-muted"><span>{r.author}</span><span>{fmt(r.createdAt)}</span>{r.isBest && <Tag color="green">{t('bestAnswer')}</Tag>}{r.status === 'PENDING' && <Tag color="orange">{t('pending')}</Tag>}</div>
              <p className="whitespace-pre-wrap">{r.body}</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant={r.voted ? 'primary' : 'secondary'} aria-pressed={r.voted} onClick={() => act.mutate({ path: `replies/${r.id}/vote` })}>{t('upvote', { count: r.upvotes })}</Button>
                {tp.isMine && !r.isBest && r.status === 'PUBLISHED' && <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: `replies/${r.id}/best` })}>{t('markBest')}</Button>}
                <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: `replies/${r.id}/flag` })}>{t('report')}</Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {act.error && <Banner tone="danger">{errMessage(act.error, t('failed'))}</Banner>}
      {tp.status === 'OPEN' && p.can('community.post') && (
        <Card className="flex flex-col gap-2">
          {reply.error && <Banner tone="danger">{errMessage(reply.error, t('failed'))}</Banner>}
          <Field label={t('yourReply')}>{(fid) => <Textarea id={fid} rows={4} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
          <Button variant="primary" loading={reply.isPending} disabled={body.trim().length < 2} onClick={() => reply.mutate()}>{t('reply')}</Button>
        </Card>
      )}
      {tp.status === 'CLOSED' && <Banner tone="info">{t('closed')}</Banner>}
    </div>
  );
}

export function CommunityPortal({ path }: { path: string[] }) {
  return path[0] ? <TopicPage id={path[0]} /> : <List />;
}
