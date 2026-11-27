'use client';

import { useTranslations } from 'next-intl';
import { Button, Card, EmptyState, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useAdminAction, useAdminList } from '../portal/admin-hooks';

type Item = { id: string; title?: string; body: string | null; status: string; author: string | null; flagCount: number; createdAt: string; escalated?: boolean };
type Queue = { topics: Item[]; replies: Item[] };

export function CommunityAdminPage() {
  const t = useTranslations('community.admin');
  const q = useAdminList<Queue>('community', '/community/moderation-queue');
  const act = useAdminAction('community', (v: { kind: 'topics' | 'replies'; id: string; action: string }) => api.post(`/community/${v.kind}/${v.id}/${v.action}`));
  const escalate = useAdminAction('community', (id: string) => api.post(`/community/topics/${id}/escalate`), { success: t('escalated') });
  const card = (kind: 'topics' | 'replies', i: Item) => (
    <li key={i.id}>
      <Card className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{i.title ?? t('reply')}</span><span className="text-sm text-fg-muted">{i.author}</span>
          {i.status === 'PENDING' && <Tag color="orange">{t('pending')}</Tag>}
          {i.flagCount > 0 && <Tag color="red">{t('flags', { count: i.flagCount })}</Tag>}
        </div>
        {i.body && <p className="whitespace-pre-wrap text-fg-muted">{i.body.slice(0, 400)}</p>}
        <div className="flex flex-wrap gap-2">
          {i.status === 'PENDING' && <Button size="sm" variant="primary" onClick={() => act.mutate({ kind, id: i.id, action: 'approve' })}>{t('approve')}</Button>}
          {i.flagCount > 0 && <Button size="sm" variant="secondary" onClick={() => act.mutate({ kind, id: i.id, action: 'dismiss_flags' })}>{t('dismiss')}</Button>}
          <Button size="sm" variant="danger" onClick={() => act.mutate({ kind, id: i.id, action: 'hide' })}>{t('hide')}</Button>
          {kind === 'topics' && !i.escalated && <Button size="sm" variant="ghost" onClick={() => escalate.mutate(i.id)}>{t('toTicket')}</Button>}
        </div>
      </Card>
    </li>
  );
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-fg-muted">{t('hint')}</p>
      {q.isLoading ? <Skeleton className="h-40" /> : !q.data || (!q.data.topics.length && !q.data.replies.length) ? <EmptyState title={t('empty')} /> : (
        <>
          {q.data.topics.length > 0 && <section className="flex flex-col gap-2"><h2 className="font-semibold">{t('topics')}</h2><ul className="flex flex-col gap-2">{q.data.topics.map((i) => card('topics', i))}</ul></section>}
          {q.data.replies.length > 0 && <section className="flex flex-col gap-2"><h2 className="font-semibold">{t('replies')}</h2><ul className="flex flex-col gap-2">{q.data.replies.map((i) => card('replies', i))}</ul></section>}
        </>
      )}
    </div>
  );
}
