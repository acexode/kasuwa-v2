'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, EmptyState, FileTextIcon, Input, PlusIcon, Sheet, Skeleton } from '@kasuwa/ui';
import { Pill, relChip, relChipOn, SearchBox } from '@/features/relay/relay-ui';
import { shortDay } from '@/features/relay/detail-ui';
import { notify } from '@/shell/notify';
import { useCreateFolder, useLibraryFolders, useLibraryItems, useLinkItem, type LibraryFolder, type LibraryItem } from './use-document-library';

const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const pathOf = (f: LibraryFolder, all: LibraryFolder[]) => (f.parentId ? `${all.find((x) => x.id === f.parentId)?.name ?? ''} / ${f.name}` : f.name);
const KIND_TONE = { UPLOAD: 'neutral', GENERATED: 'jade', SIGNED: 'champagne' } as const;

/** The workspace document library beside a record: browse folders, then link a file to this record (or take the link off). */
export function DocumentLibrarySheet({ object, recordId, open, onClose }: { object: string; recordId: string; open: boolean; onClose: () => void }) {
  const t = useTranslations('w24d.library');
  const locale = useLocale();
  const folders = useLibraryFolders();
  const items = useLibraryItems({ object, id: recordId });
  const link = useLinkItem();
  const create = useCreateFolder();
  const [folder, setFolder] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const target = { object, id: recordId };
  const linked = (i: LibraryItem) => (i.links ?? []).some((l) => l.id === recordId);
  const shown = (items.data ?? []).filter((i) => (!folder || i.folderId === folder) && i.name.toLowerCase().includes(q.trim().toLowerCase()));

  const toggle = (i: LibraryItem) => link.mutate({ itemId: i.id, target, unlink: linked(i) }, {
    onSuccess: () => notify.success(linked(i) ? t('unlinked', { name: i.name }) : t('linked', { name: i.name })),
    onError: (e) => notify.error(e, t('failed')),
  });
  const addFolder = () => create.mutate({ name: name.trim(), parentId: folder }, { onSuccess: (f) => { setAdding(false); setName(''); setFolder(f.id); }, onError: (e) => notify.error(e, t('failed')) });

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={t('title')} subtitle={t('lead')} closeLabel={t('close')}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        <SearchBox value={q} onChange={setQ} placeholder={t('search')} />
        {folders.error || items.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('folders')}>
          <button type="button" className={folder === null ? relChipOn : relChip} onClick={() => setFolder(null)}>{t('all')}</button>
          {(folders.data ?? []).map((f) => <button key={f.id} type="button" className={folder === f.id ? relChipOn : relChip} onClick={() => setFolder(f.id)}>{pathOf(f, folders.data ?? [])}</button>)}
          {adding ? (
            <span className="inline-flex items-center gap-1.5">
              <Input aria-label={t('folderName')} className="h-8 w-40" value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && addFolder()} />
              <Button size="sm" variant="primary" disabled={!name.trim()} loading={create.isPending} onClick={addFolder}>{t('createFolder')}</Button>
            </span>
          ) : <button type="button" className={`${relChip} gap-1`} onClick={() => setAdding(true)}><PlusIcon size={12} />{t('newFolder')}</button>}
        </div>
        {items.isLoading ? <Skeleton className="h-40 w-full" /> : null}
        {items.data && !shown.length ? <EmptyState title={q || folder ? t('noMatch') : t('empty')} description={q || folder ? undefined : t('emptyHint')} /> : null}
        <ul className="m-0 flex list-none flex-col p-0">
          {shown.map((i) => (
            <li key={i.id} className="flex items-center gap-3 border-b border-divider py-3 last:border-b-0">
              <span aria-hidden className="flex size-8 flex-none items-center justify-center rounded-[8px] bg-surface-sunken text-slate-strong"><FileTextIcon size={14} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold">{i.name}</span>
                <span className="block truncate text-[12px] text-slate">{size(i.size)} · {shortDay(i.createdAt, locale)}</span>
              </span>
              <Pill tone={KIND_TONE[i.kind]}>{t(`kind.${i.kind}`)}</Pill>
              <Button size="sm" variant={linked(i) ? 'ghost' : 'secondary'} disabled={link.isPending} onClick={() => toggle(i)}>{linked(i) ? t('unlink') : t('link')}</Button>
            </li>
          ))}
        </ul>
      </div>
    </Sheet>
  );
}
