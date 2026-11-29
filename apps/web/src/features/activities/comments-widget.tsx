'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Avatar, Button, EmptyState, IconButton, Skeleton, ReplyIcon, TrashIcon } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useComments, useCreateComment, useDeleteComment, useMembers, type Comment, type RichDoc, type Target } from './api';
import { EMPTY_DOC } from './rich-doc';
import { RichEditor } from './rich-editor-lazy';
import { LoadError } from '@/shell/load-error';

function Composer({ target, parentId, onDone, autoLabel }: { target: Target; parentId?: string; onDone?: () => void; autoLabel: string }) {
  const t = useTranslations('recordPage.comments');
  const create = useCreateComment(target);
  const [body, setBody] = useState<RichDoc>(EMPTY_DOC);
  const [nonce, setNonce] = useState(0);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate({ body, parentId }, {
          onSuccess: () => { setBody(EMPTY_DOC); setNonce((n) => n + 1); onDone?.(); },
          onError: (err) => notify.error(err),
        });
      }}
    >
      <RichEditor key={nonce} value={null} onChange={setBody} ariaLabel={autoLabel} placeholder={t('placeholder')} allowImages={false} />
      <div className="flex justify-end gap-2">
        {onDone && <Button type="button" size="sm" variant="ghost" onClick={onDone}>{t('cancel')}</Button>}
        <Button type="submit" size="sm" disabled={create.isPending}>{parentId ? t('reply') : t('post')}</Button>
      </div>
    </form>
  );
}

function CommentView({ c, target, names, depth }: { c: Comment; target: Target; names: Map<string, string>; depth: number }) {
  const t = useTranslations('recordPage.comments');
  const fmt = useFormat();
  const del = useDeleteComment(target);
  const [replying, setReplying] = useState(false);
  const author = (c.authorMemberId && names.get(c.authorMemberId)) || t('someone');
  return (
    <li className="flex flex-col gap-1">
      <div className="flex gap-2">
        <Avatar name={author} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm">
            <strong>{author}</strong>
            <span className="text-xs text-fg-subtle">{fmt.relative(c.createdAt)}</span>
            <span className="flex-1" />
            {depth === 0 && <IconButton size="sm" variant="ghost" label={t('replyTo', { author })} icon={<ReplyIcon size={12} />} onClick={() => setReplying(true)} />}
            <IconButton size="sm" variant="ghost" label={t('delete')} icon={<TrashIcon size={12} />} onClick={() => del.mutate(c.id, { onError: (e) => notify.error(e) })} />
          </div>
          <RichEditor value={c.body} editable={false} ariaLabel={t('commentBy', { author })} className="border-0" allowImages={false} />
        </div>
      </div>
      {(c.replies.length > 0 || replying) && (
        <ul className="ml-8 flex flex-col gap-2 border-l border-border pl-3">
          {c.replies.map((r) => <CommentView key={r.id} c={r} target={target} names={names} depth={depth + 1} />)}
          {replying && <li><Composer target={target} parentId={c.id} onDone={() => setReplying(false)} autoLabel={t('replyTo', { author })} /></li>}
        </ul>
      )}
    </li>
  );
}

/** Comments / feed on a record: threaded, with @mentions. Not a layout widget type of its own; shown inside TIMELINE. */
export function CommentsThread({ target }: { target: Target }) {
  const t = useTranslations('recordPage.comments');
  const comments = useComments(target);
  const members = useMembers();
  const names = new Map((members.data ?? []).map((m) => [m.id, m.name]));
  if (comments.error) return <LoadError error={comments.error} onRetry={() => void comments.refetch()} />;
  if (!comments.data) return <Skeleton className="h-16 w-full" />;
  return (
    <div className="flex flex-col gap-3">
      <Composer target={target} autoLabel={t('newComment')} />
      {comments.data.length === 0 ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col gap-3" aria-label={t('title')}>
          {comments.data.map((c) => <CommentView key={c.id} c={c} target={target} names={names} depth={0} />)}
        </ul>
      )}
    </div>
  );
}

/** RICH_TEXT-style widget slot for comments (`config.kind = 'comments'` on a CUSTOM widget, or the TIMELINE widget). */
export function CommentsWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.comments');
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  return <CommentsThread target={{ object, id: recordId }} />;
}
