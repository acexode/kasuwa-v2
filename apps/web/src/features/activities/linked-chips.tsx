'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cn, getIcon, Popover, Select, CloseIcon, PlusIcon } from '@kasuwa/ui';
import { useParams } from 'next/navigation';
import { RefPicker } from '@/features/fields/pickers';
import { useTitle } from '@/features/fields/titles';
import { openSidePanel } from '@/shell/registry/side-panels';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, ObjectMetadata } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import type { Target } from './api';

const PERSON = new Set(['person', 'contact', 'lead', 'user']);
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

/** Record chip as the record-page designs draw it: 20px tile or initials, 12.5px/500 label, 6px radius, no fill. */
export function RelChip({ object, id, size = 'sm', className, plain }: { object: string; id: string; size?: 'sm' | 'md'; className?: string; /** Text link only, as the record header draws company and owner: jade link, or ink for `ink`. */ plain?: 'link' | 'ink' }) {
  const params = useParams<{ tenant?: string }>();
  const t = useTranslations('fields');
  const title = useTitle({ kind: 'record', object }, id);
  const u = title.data?.untitled;
  const label = u ? (u.kind === 'draftInvoice' ? t('draftInvoice') : t('untitledRecord', { object: u.object })) : title.data?.label;
  const Icon = getIcon(title.data?.icon ?? undefined);
  if (plain) {
    const plainCls = cn('inline-flex max-w-full min-w-0 items-center truncate no-underline hover:underline', plain === 'link' ? 'text-jade-link' : 'font-medium text-ink', className);
    if (!label) return <span className={plainCls} aria-busy>…</span>;
    return (
      <a
        href={`/${params?.tenant ?? getTenant() ?? ''}/objects/${object}/${id}`}
        className={plainCls}
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); openSidePanel('record.preview', { object, id }); }}
      >
        {label}
      </a>
    );
  }
  const cls = cn('inline-flex max-w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-md pl-0.5 pr-2 font-medium text-ink no-underline hover:bg-seg-track', size === 'sm' ? 'h-[22px] text-[12.5px]' : 'h-6 text-[13px]', className);
  if (!label) return <span className={cls} aria-busy>…</span>;
  return (
    <a
      href={`/${params?.tenant ?? getTenant() ?? ''}/objects/${object}/${id}`}
      className={cls}
      onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); openSidePanel('record.preview', { object, id }); }}
    >
      {PERSON.has(object)
        ? <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-status-offline-tint text-[9px] font-bold text-slate-strong">{initials(label)}</span>
        : <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-[5px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><Icon size={12} /></span>}
      <span className="truncate">{label}</span>
    </a>
  );
}

const same = (a: Target, b: Target) => a.object === b.object && a.id === b.id;

/** Pure: the targets that are not the record being viewed ("Also on ..."). */
export const otherTargets = (targets: Target[], here: Target): Target[] => targets.filter((t) => !same(t, here));

/** "Also on <chips>" for an item linked to more than one record; renders nothing when it is only on this one. */
export function AlsoOn({ targets, here }: { targets: Target[]; here: Target }) {
  const t = useTranslations('recordPage.ws');
  const others = otherTargets(targets, here);
  if (!others.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="also-on">
      <span className="text-xs text-slate">{t('alsoOn')}</span>
      {others.map((o) => <RelChip key={`${o.object}:${o.id}`} object={o.object} id={o.id} />)}
    </div>
  );
}

function useLinkableObjects() {
  return useQuery({
    queryKey: qk(getTenant(), 'metadata', 'objects', 'linkable'),
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<ListResponse<ObjectMetadata>>('/metadata/objects')).data.filter((o) => o.isActive && o.labelIdentifierField),
  });
}

function LinkPicker({ onPick, onClose }: { onPick: (t: Target) => void; onClose: () => void }) {
  const t = useTranslations('recordPage.ws');
  const objects = useLinkableObjects();
  const [object, setObject] = useState('');
  return (
    <div className="flex w-72 flex-col gap-2 p-2">
      <Select
        aria-label={t('linkObject')}
        value={object}
        placeholder={t('linkObject')}
        onValueChange={setObject}
        options={(objects.data ?? []).map((o) => ({ value: o.apiName, label: o.labelSingular }))}
      />
      {object && <RefPicker target={{ kind: 'record', object }} label={t('linkRecord')} value={null} allowCreate={false} onCancel={onClose} onChange={(id) => { if (id) onPick({ object, id }); onClose(); }} />}
    </div>
  );
}

/** The composer's "Linked to" row: starts with the current record, each chip removable, "+ Link" adds more. */
export function LinkedTo({ targets, locked, onChange }: { targets: Target[]; locked?: Target; onChange: (next: Target[]) => void }) {
  const t = useTranslations('recordPage.ws');
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="linked-to">
      <span className="mr-0.5 text-xs text-slate">{t('linkedTo')}</span>
      {targets.map((x) => (
        <span key={`${x.object}:${x.id}`} className="inline-flex items-center gap-0.5">
          <RelChip object={x.object} id={x.id} />
          {!(locked && same(locked, x)) && (
            <button type="button" aria-label={t('unlink')} className="grid size-5 place-items-center rounded-full text-fg-subtle hover:bg-seg-track hover:text-ink" onClick={() => onChange(targets.filter((y) => !same(x, y)))}>
              <CloseIcon size={11} aria-hidden />
            </button>
          )}
        </span>
      ))}
      <Popover
        open={open}
        onOpenChange={setOpen}
        trigger={<button type="button" className="inline-flex h-[22px] items-center gap-1 rounded-md border border-dashed border-ring-control px-1.5 text-xs text-slate-strong hover:bg-seg-track"><PlusIcon size={12} aria-hidden />{t('link')}</button>}
      >
        <LinkPicker onClose={() => setOpen(false)} onPick={(x) => !targets.some((y) => same(x, y)) && onChange([...targets, x])} />
      </Popover>
    </div>
  );
}
