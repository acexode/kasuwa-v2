'use client';

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, EmptyState, IconButton, Input, Skeleton } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useDeleteNote, useNotes, useSaveNote, type Note, type RichDoc } from './api';
import { EMPTY_DOC } from './rich-doc';
import { RichEditor } from './rich-editor-lazy';

function NoteForm({ target, note, onDone }: { target: { object: string; id: string }; note?: Note; onDone: () => void }) {
  const t = useTranslations('recordPage.notes');
  const save = useSaveNote(target);
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState<RichDoc>(note?.body ?? EMPTY_DOC);
  return (
    <form
      className="flex flex-col gap-2 rounded-card bg-surface p-3 ring-1 ring-ring"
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

/** NOTES widget: notes linked to this record, with a rich-text editor. */
export function NotesWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.notes');
  const fmt = useFormat();
  const target = { object, id: recordId };
  const notes = useNotes(target);
  const del = useDeleteNote(target);
  const [composing, setComposing] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  if (notes.error) return <Banner tone="danger">{notes.error.message}</Banner>;
  if (!notes.data) return <Skeleton className="h-20 w-full" />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        {!composing && <Button size="sm" leftIcon={<Plus size={14} />} onClick={() => setComposing(true)}>{t('new')}</Button>}
      </div>
      {composing && <NoteForm target={target} onDone={() => setComposing(false)} />}
      {!composing && notes.data.length === 0 && <EmptyState title={t('empty')} description={t('emptyHint')} />}
      <ul className="flex flex-col gap-2">
        {notes.data.map((n) => (
          <li key={n.id} className="rounded-card bg-surface p-3 ring-1 ring-ring">
            {editId === n.id ? (
              <NoteForm target={target} note={n} onDone={() => setEditId(null)} />
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <strong className="flex-1 truncate text-base font-semibold text-ink">{n.title || t('untitled')}</strong>
                  <span className="text-xs text-fg-subtle">{fmt.relative(n.updatedAt)}</span>
                  <IconButton size="sm" variant="ghost" label={t('edit', { title: n.title || t('untitled') })} icon={<Pencil size={12} />} onClick={() => setEditId(n.id)} />
                  <IconButton size="sm" variant="ghost" label={t('delete', { title: n.title || t('untitled') })} icon={<Trash2 size={12} />} onClick={() => del.mutate(n.id, { onError: (e) => notify.error(e) })} />
                </div>
                <RichEditor value={n.body} editable={false} ariaLabel={n.title || t('untitled')} className="border-0" allowImages={false} />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
