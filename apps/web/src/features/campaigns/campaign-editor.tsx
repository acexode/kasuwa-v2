'use client';

import type { Editor } from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Banner, Button, Card, Field, Input, Select } from '@kasuwa/ui';
import { RichEditor } from '@/features/activities/rich-editor-lazy';
import { useAction, useList } from '@/features/email/hooks';
import { useViews } from '@/features/views/data';
import { api } from '@/lib/api';
import type { Filter, ListResponse, RecordRow } from '@/lib/contracts';

type CList = { id: string; name: string; members: number };
type Topic = { id: string; name: string };

/** People are the only audience object for now: a campaign mails each person's primary email. */
export const AUDIENCE_OBJECT = 'person';
const MAX_AUDIENCE = 10000;
const CHUNK = 500;
const noMembers = async () => [];

/** The person ids matching a view's filter (paged, capped). Exported for tests. */
export async function collectPersonIds(filter: Filter | undefined): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.post<ListResponse<RecordRow>>(`/records/${AUDIENCE_OBJECT}/query`, { filter, cursor, limit: 200 });
    ids.push(...page.data.map((r) => r.id));
    cursor = page.pageInfo.hasNextPage ? (page.pageInfo.endCursor ?? undefined) : undefined;
  } while (cursor && ids.length < MAX_AUDIENCE);
  return ids.slice(0, MAX_AUDIENCE);
}

/** Creates a list from a saved view's current matches and returns its id. */
export async function listFromView(name: string, filter: Filter | undefined): Promise<{ listId: string; count: number }> {
  const ids = await collectPersonIds(filter);
  const list = (await api.post<{ data: { id: string } }>('/campaigns/lists', { name })).data;
  for (let i = 0; i < ids.length; i += CHUNK) await api.post(`/campaigns/lists/${list.id}/members`, { personIds: ids.slice(i, i + CHUNK) });
  return { listId: list.id, count: ids.length };
}

/**
 * New-campaign form: the message is written in the rich-text editor (sent as HTML) and the audience is either a mailing
 * list or a saved view of people (snapshotted into a list when the draft is created).
 */
export function CampaignEditor() {
  const t = useTranslations('campaigns');
  const lists = useList<CList>('/campaigns/lists');
  const topics = useList<Topic>('/campaigns/topics');
  const views = useViews(AUDIENCE_OBJECT);
  const editor = useRef<Editor | null>(null);
  const [f, setF] = useState({ name: '', subject: '', fromEmail: '', listId: '', topicId: '', viewId: '' });
  const [source, setSource] = useState<'list' | 'view'>('list');
  const [hasBody, setHasBody] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const create = useAction(async () => {
    let listId = f.listId || undefined;
    if (source === 'view') {
      const view = views.data?.find((v) => v.id === f.viewId);
      if (!view) throw new Error(t('pickView'));
      const made = await listFromView(`${f.name} · ${view.name}`, view.filter);
      listId = made.listId;
      setNote(t('audienceFromView', { count: made.count, view: view.name }));
    }
    return api.post('/campaigns', { name: f.name, subject: f.subject, bodyHtml: editor.current?.getHTML() ?? '', fromEmail: f.fromEmail, listId, topicId: f.topicId || undefined });
  }, { success: t('created') });

  const audienceReady = source === 'list' ? true : !!f.viewId;
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('new')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('name')}>{(id) => <Input id={id} value={f.name} onChange={set('name')} />}</Field>
        <Field label={t('from')}>{(id) => <Input id={id} type="email" value={f.fromEmail} onChange={set('fromEmail')} />}</Field>
        <Field label={t('subject')}>{(id) => <Input id={id} value={f.subject} onChange={set('subject')} />}</Field>
        <Field label={t('topic')}>{(id) => <Select id={id} value={f.topicId} placeholder={t('noTopic')} onValueChange={(v) => setF({ ...f, topicId: v })} options={(topics.data ?? []).map((x) => ({ value: x.id, label: x.name }))} />}</Field>
        <Field label={t('audienceSource')}>
          {(id) => <Select id={id} value={source} onValueChange={(v) => setSource(v as 'list' | 'view')} options={[{ value: 'list', label: t('sourceList') }, { value: 'view', label: t('sourceView') }]} />}
        </Field>
        {source === 'list' ? (
          <Field label={t('audience')}>{(id) => <Select id={id} value={f.listId} placeholder={t('pickList')} onValueChange={(v) => setF({ ...f, listId: v })} options={(lists.data ?? []).map((l) => ({ value: l.id, label: `${l.name} (${l.members})` }))} />}</Field>
        ) : (
          <Field label={t('audienceView')} hint={t('audienceViewHint')}>{(id) => <Select id={id} value={f.viewId} placeholder={t('pickView')} onValueChange={(v) => setF({ ...f, viewId: v })} options={(views.data ?? []).map((v) => ({ value: v.id, label: v.name }))} />}</Field>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t('body')}</span>
        <RichEditor
          value={null}
          ariaLabel={t('body')}
          allowImages={false}
          searchMembersFn={noMembers}
          onEditorReady={(e) => { editor.current = e; }}
          onChange={(doc) => setHasBody((doc.content ?? []).some((n) => n.type !== 'paragraph' || (n.content?.length ?? 0) > 0))}
        />
        <p className="text-sm text-fg-muted">{t('mergeHint')}</p>
      </div>
      {note ? <Banner tone="success">{note}</Banner> : null}
      <div>
        <Button variant="primary" loading={create.isPending} disabled={!f.name || !f.subject || !f.fromEmail || !hasBody || !audienceReady} onClick={() => create.mutate(undefined)}>{t('create')}</Button>
      </div>
    </Card>
  );
}
