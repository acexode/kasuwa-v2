'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, EmptyState, Skeleton } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useApplyTags, useTagOptions, type TagApplyBody } from './use-bulk-tags';

type Mode = 'add' | 'remove';

/** Add or remove tags on the selected records in one go. */
export function BulkTagsDialog({ open, onOpenChange, object, ids, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; object: TagApplyBody['object']; ids: string[]; onDone: () => void }) {
  const t = useTranslations('w24cSales.tags');
  const tags = useTagOptions(open);
  const apply = useApplyTags();
  const [mode, setMode] = useState<Mode>('add');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = () => apply.mutate({ object, ids, add: mode === 'add' ? [...picked] : [], remove: mode === 'remove' ? [...picked] : [] }, {
    onSuccess: (r) => { notify.success(t('done', { count: r.updated })); setPicked(new Set()); onOpenChange(false); onDone(); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('title', { count: ids.length })} closeLabel={t('close')}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button><Button variant="primary" disabled={picked.size === 0 || apply.isPending} onClick={run}>{t(mode === 'add' ? 'apply' : 'removeApply')}</Button></>}>
      <div className="flex flex-col gap-3">
        <div role="radiogroup" aria-label={t('mode')} className="flex gap-2">
          {(['add', 'remove'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`h-8 rounded-full border-0 px-3 text-[13px] font-medium ${mode === m ? 'bg-seg-active text-text-strong shadow-[0_0_0_1px_var(--k-ring)]' : 'bg-seg-track text-slate'}`}>{t(m)}</button>
          ))}
        </div>
        {tags.isPending ? <Skeleton className="h-16" /> : !tags.data?.length ? <EmptyState title={t('empty')} /> : (
          <div className="flex flex-col gap-1">
            {tags.data.map((tag) => (
              <label key={tag.id} className="flex h-9 items-center gap-2.5 rounded-chip px-2 text-base hover:bg-seg-track">
                <input type="checkbox" checked={picked.has(tag.id)} onChange={() => toggle(tag.id)} />
                {tag.name}
              </label>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
