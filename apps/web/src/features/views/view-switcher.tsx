'use client';

import { Map as MapIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Dialog, DropdownMenu, Field, Input, Select, BoardIcon, CalendarIcon, ChevronDownIcon, ListIcon, PlusIcon, StarIcon, TableIcon, type MenuItem } from '@kasuwa/ui';
import type { FieldMetadata } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useViewMutations } from './data';
import { idxChip, Segmented } from './index-ui';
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

  const items: MenuItem[] = [
    ...views.map<MenuItem>((v) => ({
      label: `${v.name}${v.visibility === 'PRIVATE' ? ` (${t('private')})` : ''}${v.id === current?.id ? ' ✓' : ''}`,
      onSelect: () => onSelect(v.id),
    })),
    { type: 'separator' },
    { label: t('newView'), icon: <PlusIcon size={14} aria-hidden />, onSelect: () => { setName(''); setCreating(true); } },
    ...(current ? ([
      { type: 'separator' },
      { label: t('rename'), disabled: !(current.ownerMemberId !== null || canShare), onSelect: () => { setName(current.name); setRenaming(current); } },
      { label: t('duplicate'), onSelect: async () => { try { const d = await m.duplicate.mutateAsync(current.id); onSelect(d.id); } catch (e) { notify.error(e); } } },
      { label: current.visibility === 'PRIVATE' ? t('shareWithWorkspace') : t('makePrivate'), disabled: !(current.ownerMemberId !== null || canShare) || !canShare, onSelect: () => m.update.mutate({ id: current.id, visibility: current.visibility === 'PRIVATE' ? 'SHARED' : 'PRIVATE' }) },
      { label: t('shareWith'), disabled: !(current.ownerMemberId !== null || canShare) || !canShare || current.visibility === 'PRIVATE', onSelect: () => setSharing(current) },
      { type: 'separator' },
      {
        label: t('delete'), danger: true, disabled: !(current.ownerMemberId !== null || canShare) || views.length < 2,
        onSelect: async () => {
          if (await confirm({ title: t('deleteViewTitle', { name: current.name }), description: t('deleteViewBody'), confirmLabel: t('delete'), danger: true })) {
            try { await m.remove.mutateAsync(current.id); onSelect(views.find((x) => x.id !== current.id)!.id); } catch (e) { notify.error(e); }
          }
        },
      },
    ] as MenuItem[]) : []),
  ];

  return (
    <>
      <DropdownMenu
        items={items}
        trigger={
          <button type="button" aria-label={t('views')} data-testid="view-chip" className={idxChip}>
            <StarIcon size={14} strokeWidth={2} aria-hidden className="shrink-0" />
            <span className="max-w-56 truncate">{current?.name}</span>
            {dirty && <span role="img" aria-label={t('unsavedDot')} className="size-1.5 rounded-full bg-status-wrap" />}
            <ChevronDownIcon size={12} strokeWidth={2.2} aria-hidden className="shrink-0" />
          </button>
        }
      />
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
    </>
  );
}

/** The Table / Kanban / Map segmented switch: each tab opens the first saved view of that type, or makes one. */
export function ViewTypeSwitch({ object, objectId, views, currentId, fields, canShare, onSelect, labels, order }: Pick<ViewSwitcherProps, 'object' | 'objectId' | 'views' | 'currentId' | 'fields' | 'canShare' | 'onSelect'> & { labels?: Partial<Record<ViewType, string>>; order?: ViewType[] }) {
  const t = useTranslations('views');
  const m = useViewMutations(object);
  const current = views.find((v) => v.id === currentId) ?? views[0];
  // Table and Kanban are always offered; the rest only once a view of that type exists.
  const types = (order ?? ['TABLE', 'KANBAN', 'MAP', 'CALENDAR', 'LIST']).filter((x) => x === 'TABLE' || x === 'KANBAN' || views.some((v) => v.type === x));
  const label = (x: ViewType) => labels?.[x] ?? t(`type.${x}`);
  const pick = async (type: ViewType) => {
    const existing = views.find((v) => v.type === type);
    if (existing) return onSelect(existing.id);
    try {
      const v = await m.create.mutateAsync({ objectId, name: label(type), type, visibility: canShare ? 'SHARED' : 'PRIVATE', settings: defaultSettingsFor(type, fields) });
      onSelect(v.id);
    } catch (e) { notify.error(e); }
  };
  return <Segmented<ViewType> label={t('viewType')} value={current?.type} onChange={(x) => void pick(x)} items={types.map((x) => ({ value: x, label: label(x), testId: `seg-${x}` }))} />;
}
