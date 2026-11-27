'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Article = { id: string; title: string; summary: string | null; body: string; status: string; visibility: string; locale: string; version: number; reviewNote: string | null; viewCount: number; helpfulYes: number; helpfulNo: number };
type Version = { version: number; note: string | null; createdAt: string };

const statusColor = (s: string): 'gray' | 'orange' | 'green' => (s === 'published' ? 'green' : s === 'in_review' ? 'orange' : 'gray');

/** Which review actions the UI offers for a status. Mirrors the server's transition table; the server stays the authority. */
export function actionsFor(status: string): ('submit' | 'approve' | 'reject' | 'archive' | 'restore')[] {
  switch (status) {
    case 'draft': return ['submit', 'archive'];
    case 'in_review': return ['approve', 'reject'];
    case 'published': return ['archive'];
    case 'archived': return ['restore'];
    default: return [];
  }
}

function Editor({ article, onClose }: { article: Article | null; onClose: () => void }) {
  const t = useTranslations('knowledge');
  const [title, setTitle] = useState(article?.title ?? '');
  const [summary, setSummary] = useState(article?.summary ?? '');
  const [body, setBody] = useState(article?.body ?? '');
  const [visibility, setVisibility] = useState(article?.visibility ?? 'internal');
  const [note, setNote] = useState('');
  const versions = useServiceQuery<Version[]>(article ? `/knowledge/articles/${article.id}/versions` : null);
  const save = useServiceAction(
    () => (article ? api.patch(`/knowledge/articles/${article.id}`, { title, summary: summary || null, body, visibility }) : api.post('/knowledge/articles', { title, summary: summary || null, body, visibility })),
    { success: t('saved'), onDone: onClose },
  );
  const act = useServiceAction((action: string) => api.post(`/knowledge/articles/${article!.id}/${action}`, action === 'reject' ? { note } : {}), { onDone: onClose });
  const locked = article?.status === 'in_review';
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-md font-semibold">{article ? t('edit') : t('new')}</h2>
        {article && <Tag color={statusColor(article.status)}>{t(`status.${article.status}`)}</Tag>}
        {article && <span className="text-sm text-fg-muted">v{article.version}</span>}
        <Button className="ml-auto" size="sm" variant="ghost" onClick={onClose}>{t('close')}</Button>
      </div>
      {article?.status === 'published' && <p className="text-sm text-warning">{t('editPublishedWarning')}</p>}
      {article?.reviewNote && article.status === 'draft' && <p className="text-sm text-fg-muted">{t('reviewNote', { note: article.reviewNote })}</p>}
      <Field label={t('articleTitle')}>{(id) => <Input id={id} value={title} disabled={locked} onChange={(e) => setTitle(e.target.value)} />}</Field>
      <Field label={t('summary')}>{(id) => <Input id={id} value={summary} disabled={locked} onChange={(e) => setSummary(e.target.value)} />}</Field>
      <Field label={t('visibility')}>{(id) => <Select id={id} value={visibility} disabled={locked} onValueChange={setVisibility} options={[{ value: 'internal', label: t('internal') }, { value: 'public', label: t('public') }]} />}</Field>
      <Field label={t('body')}>{(id) => <Textarea id={id} rows={12} value={body} disabled={locked} onChange={(e) => setBody(e.target.value)} />}</Field>
      <div className="flex flex-wrap items-center gap-2">
        {!locked && <Button variant="primary" disabled={!title.trim() || save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</Button>}
        {article && actionsFor(article.status).map((a) => (
          <Button key={a} variant={a === 'archive' || a === 'reject' ? 'danger' : 'secondary'} disabled={a === 'reject' && !note.trim()} onClick={() => act.mutate(a)}>{t(`actions.${a}`)}</Button>
        ))}
        {article?.status === 'in_review' && <Input aria-label={t('rejectNote')} placeholder={t('rejectNote')} value={note} onChange={(e) => setNote(e.target.value)} />}
      </div>
      {article && versions.data && (
        <details>
          <summary className="cursor-pointer text-sm text-fg-muted">{t('versions', { count: versions.data.length })}</summary>
          <ul className="mt-1 text-sm">{versions.data.map((v) => <li key={v.version}>v{v.version} · {v.note ?? ''} · <time>{new Date(v.createdAt).toLocaleString()}</time></li>)}</ul>
        </details>
      )}
    </Card>
  );
}

export function KnowledgePage() {
  const t = useTranslations('knowledge');
  const [status, setStatus] = useState('all');
  const filter = status === 'all' ? {} : { status: { eq: status } };
  const q = useServiceQuery<Article[]>(`/records/knowledgeArticle?filter=${encodeURIComponent(JSON.stringify(filter))}&sort=updatedAt:desc&limit=100`, status);
  const [editing, setEditing] = useState<Article | 'new' | null>(null);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <Select aria-label={t('filterStatus')} className="ml-auto w-40" value={status} onValueChange={setStatus} options={['all', 'draft', 'in_review', 'published', 'archived'].map((s) => ({ value: s, label: s === 'all' ? t('all') : t(`status.${s}`) }))} />
        <Button variant="primary" onClick={() => setEditing('new')}>{t('new')}</Button>
      </div>
      {editing && <Editor key={editing === 'new' ? 'new' : editing.id} article={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {q.isLoading ? <Skeleton className="h-24" /> : q.data?.length ? q.data.map((a) => (
        <Card key={a.id} className="flex items-center gap-2">
          <button type="button" className="font-medium hover:underline" onClick={() => setEditing(a)}>{a.title}</button>
          <Tag color={statusColor(a.status)}>{t(`status.${a.status}`)}</Tag>
          <Tag>{a.visibility === 'public' ? t('public') : t('internal')}</Tag>
          <Tag>{a.locale}</Tag>
          <span className="ml-auto text-sm text-fg-muted">{t('stats', { views: a.viewCount, yes: a.helpfulYes, no: a.helpfulNo })}</span>
        </Card>
      )) : <p className="text-fg-muted">{t('empty')}</p>}
    </div>
  );
}
