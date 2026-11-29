'use client';

import { Map as MapIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Dialog, DropdownMenu, Field, IconButton, Input, Select, BoardIcon, CalendarIcon, ChevronDownIcon, ListIcon, PlusIcon, TableIcon } from '@kasuwa/ui';
import type { FieldMetadata } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useViewMutations } from './data';
import type { ViewDto, ViewType } from './model';
import { ViewSharingDialog } from '@/features/settings/sharing-picker';

const ICONS = { TABLE: TableIcon, KANBAN: BoardIcon, CALENDAR: CalendarIcon, LIST: ListIcon, MAP: MapIcon } as const;

export function defaultSettingsFor(type: ViewType, fields: FieldMetadata[]): Record<string, unknown> {
  if (type === 'KANBAN') {
    const f = fields.find((x) => x.type === 'SELECT' && x.isActive);
    return f ? { kanbanField: f.apiName } : {};
  }
  if (type === 'CALENDAR') {
    const f = fields.find((x) => (x.type === 'DATE' || x.type === 'DATE_TIME') && x.isActive && !x.isSystem) ?? fields.find((x) => x.apiName === 'createdAt');
    return f ? { calendarStartField: f.apiName, calendarLayout: 'month' } : {};
  }
  if (type === 'MAP') {
    const f = fields.find((x) => x.type === 'GEOLOCATION' && x.isActive) ?? fields.find((x) => x.type === 'ADDRESS' && x.isActive);
    return f ? { mapField: f.apiName } : {};
  }
  return {};
}

export type ViewSwitcherProps = {
  object: string;
  objectId: string;
  views: ViewDto[];
  currentId: string;
  fields: FieldMetadata[];
  canShare: boolean;
  onSelect: (id: string) => void;
  /** Current filter/sorts to seed a new view with (like "save as"). */
  seed?: { filter: unknown; sorts: unknown; groupBy: unknown };
  /** Opens the create dialog on mount (the "Create view" command navigates here with ?newView=1). */
  openCreate?: boolean;
  /** The current view has unsaved changes: its tab shows a dot. */
  dirty?: boolean;
  /** Records in the current view, shown beside its tab name. */
  count?: number;
};

export function ViewSwitcher({ object, objectId, views, currentId, fields, canShare, onSelect, seed, openCreate, dirty, count }: ViewSwitcherProps) {
  const t = useTranslations('views');
  const confirm = useConfirm();
  const m = useViewMutations(object);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<ViewDto | null>(null);
  const [sharing, setSharing] = useState<ViewDto | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<ViewType>('TABLE');
  useEffect(() => { if (openCreate) setCreating(true); }, [openCreate]);
  const current = views.find((v) => v.id === currentId) ?? views[0];
  const CurIcon = ICONS[current?.type ?? 'TABLE'];

  const create = async () => {
    try {
      const v = await m.create.mutateAsync({ objectId, name: name.trim(), type, visibility: canShare ? 'SHARED' : 'PRIVATE', settings: defaultSettingsFor(type, fields), ...(seed ?? {}) });
      setCreating(false);
      setName('');
      onSelect(v.id);
      notify.success(t('viewCreated'));
    } catch (e) { notify.error(e); }
  };

  const rename = async () => {
    if (!renaming) return;
    try {
      await m.update.mutateAsync({ id: renaming.id, name: name.trim() });
      setRenaming(null);
    } catch (e) { notify.error(e); }
  };

  return (
    <div className="flex min-w-0 items-end gap-5 overflow-x-auto" role="tablist" aria-label={t('views')}>
      {views.map((v) => {
        const active = v.id === current?.id;
        const owns = v.ownerMemberId !== null || canShare;
        return (
          <div key={v.id} className={`flex items-center ${active ? 'shadow-[inset_0_-2px_0_var(--color-primary)]' : ''}`}>
            <button type="button" role="tab" aria-selected={active} className={`flex h-10 items-center gap-1.5 px-0.5 text-md whitespace-nowrap ${active ? 'font-semibold text-fg' : 'font-medium text-fg-muted hover:text-fg'}`} onClick={() => onSelect(v.id)}>
              {v.name}
              {active && count !== undefined && <span className="font-normal text-slate tabular-nums">{count}</span>}
              {active && dirty && <span role="img" aria-label={t('unsavedDot')} className="size-1.5 rounded-full bg-status-wrap" />}
              {v.visibility === 'PRIVATE' && <span className="text-sm text-fg-subtle">({t('private')})</span>}
            </button>
            {active && (
              <DropdownMenu
                trigger={<button type="button" className="px-1 text-fg-subtle hover:text-fg" aria-label={t('viewMenu', { name: v.name })}><ChevronDownIcon size={12} /></button>}
                items={[
                  { label: t('rename'), disabled: !owns, onSelect: () => { setName(v.name); setRenaming(v); } },
                  { label: t('duplicate'), onSelect: async () => { try { const d = await m.duplicate.mutateAsync(v.id); onSelect(d.id); } catch (e) { notify.error(e); } } },
                  { label: v.visibility === 'PRIVATE' ? t('shareWithWorkspace') : t('makePrivate'), disabled: !owns || !canShare, onSelect: () => m.update.mutate({ id: v.id, visibility: v.visibility === 'PRIVATE' ? 'SHARED' : 'PRIVATE' }) },
                  { label: t('shareWith'), disabled: !owns || !canShare || v.visibility === 'PRIVATE', onSelect: () => setSharing(v) },
                  { type: 'separator' },
                  {
                    label: t('delete'), danger: true, disabled: !owns || views.length < 2,
                    onSelect: async () => {
                      if (await confirm({ title: t('deleteViewTitle', { name: v.name }), description: t('deleteViewBody'), confirmLabel: t('delete'), danger: true })) {
                        try { await m.remove.mutateAsync(v.id); onSelect(views.find((x) => x.id !== v.id)!.id); } catch (e) { notify.error(e); }
                      }
                    },
                  },
                ]}
              />
            )}
          </div>
        );
      })}
      <IconButton label={t('newView')} title={t('newView')} size="sm" variant="ghost" className="mb-1.5" icon={<PlusIcon size={14} />} onClick={() => { setName(''); setCreating(true); }} />
      <span className="sr-only"><CurIcon /></span>

      {sharing && (
        <ViewSharingDialog
          objectId={objectId}
          viewId={sharing.id}
          value={sharing.sharedWith}
          // The dialog saves itself (PATCH + cache refresh); nothing more to persist here.
          onChange={() => undefined}
          onClose={() => setSharing(null)}
        />
      )}
      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title={t('newView')}
        footer={<><Button variant="ghost" onClick={() => setCreating(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!name.trim() || m.create.isPending} onClick={create}>{t('create')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={t('viewName')}>{(id) => (<Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && void create()} />)}</Field>
          <Field label={t('viewType')}>{(id) => (<Select id={id} value={type} onValueChange={(v) => setType(v as ViewType)} options={(['TABLE', 'KANBAN', 'CALENDAR', 'LIST', 'MAP'] as const).map((x) => ({ value: x, label: t(`type.${x}`) }))} />)}</Field>
        </div>
      </Dialog>
      <Dialog
        open={!!renaming}
        onOpenChange={(o) => !o && setRenaming(null)}
        title={t('rename')}
        footer={<><Button variant="ghost" onClick={() => setRenaming(null)}>{t('cancel')}</Button><Button variant="primary" disabled={!name.trim()} onClick={rename}>{t('save')}</Button></>}
      >
        <Field label={t('viewName')}>{(id) => (<Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && void rename()} />)}</Field>
      </Dialog>
    </div>
  );
}
