'use client';

import { NotebookText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Avatar, Button, IconButton, Input, Skeleton, EditIcon, PlusIcon, TrashIcon } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { ActivityEmpty } from './activity-empty';
import { useDeleteNote, useNotes, useSaveNote, type Note, type RichDoc } from './api';
import { AlsoOn } from './linked-chips';
import { EMPTY_DOC } from './rich-doc';
import { RichEditor } from './rich-editor-lazy';
import { LoadError } from '@/shell/load-error';

function NoteForm({ target, note, onDone }: { target: { object: string; id: string }; note?: Note; onDone: () => void }) {
  const t = useTranslations('recordPage.notes');
  const save = useSaveNote(target);
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState<RichDoc>(note?.body ?? EMPTY_DOC);
  return (
    <form
      className="flex flex-col gap-2 rounded-card bg-surface p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ id: note?.id, title, body }, { onSuccess: onDone, onError: (err) => notify.error(err) });
      }}
    >
      <Input aria-label={t('title')} placeholder={t('title')} value={title} onChange={(e) => setTitle(e.target.value)} />
      <RichEditor value={note?.body ?? null} onChange={setBody} ariaLabel={t('body')} placeholder={t('placeholder')} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>{t('cancel')}</Button>
        <Button type="submit" size="sm" disabled={save.isPending}>{t('save')}</Button>
      </div>
    </form>
  );
}

/** NOTES widget: notes linked to this record as cards, with "Also on" chips for notes shared with other records. */
export function NotesWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.notes');
  const tw = useTranslations('recordPage.ws');
  const fmt = useFormat();
  const target = { object, id: recordId };
  const notes = useNotes(target);
  const del = useDeleteNote(target);
  const [composing, setComposing] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  if (notes.error) return <LoadError error={notes.error} onRetry={() => void notes.refetch()} />;
  if (!notes.data) return <Skeleton className="h-20 w-full" />;
  return (
    <div className="flex flex-col gap-3">
      {notes.data.length > 0 && !composing && (
        <div className="flex justify-end">
          <Button size="sm" variant="secondary" leftIcon={<PlusIcon size={14} />} onClick={() => setComposing(true)}>{t('new')}</Button>
        </div>
      )}
      {composing && <NoteForm target={target} onDone={() => setComposing(false)} />}
      {!composing && notes.data.length === 0 && (
        <ActivityEmpty icon={NotebookText} title={tw('empty.notes.title')} hint={tw('empty.notes.hint')} action={tw('empty.notes.action')} onAction={() => setComposing(true)} />
      )}
      <ul className="flex flex-col gap-3">
        {notes.data.map((n) => (
          <li key={n.id} className="group/note rounded-card bg-surface p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]">
            {editId === n.id ? (
              <NoteForm target={target} note={n} onDone={() => setEditId(null)} />
            ) : (
              <div className="flex flex-col gap-2">
                <div className="flex items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <strong className="truncate text-base font-semibold text-ink">{n.title || t('untitled')}</strong>
                    <span className="flex items-center gap-1.5 text-xs text-slate">
                      {n.createdBy?.name && <Avatar name={n.createdBy.name} size="xs" />}
                      {n.createdBy?.name ? `${n.createdBy.name} · ` : ''}<time dateTime={n.updatedAt}>{fmt.relative(n.updatedAt)}</time>
                    </span>
                  </div>
                  <IconButton size="sm" variant="ghost" className="opacity-0 focus-visible:opacity-100 group-hover/note:opacity-100" label={t('edit', { title: n.title || t('untitled') })} icon={<EditIcon size={12} />} onClick={() => setEditId(n.id)} />
                  <IconButton size="sm" variant="ghost" className="opacity-0 focus-visible:opacity-100 group-hover/note:opacity-100" label={t('delete', { title: n.title || t('untitled') })} icon={<TrashIcon size={12} />} onClick={() => del.mutate(n.id, { onError: (e) => notify.error(e) })} />
                </div>
                <RichEditor value={n.body} editable={false} ariaLabel={n.title || t('untitled')} className="border-0" allowImages={false} />
                <AlsoOn targets={n.targets} here={target} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
