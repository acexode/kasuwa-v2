'use client';

import { Group, Heart, Rows3, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Dialog, DropdownMenu, IconButton, type MenuItem, DownloadIcon, LinkIcon, MoreIcon, PlusIcon, TableIcon, TrashIcon, UploadIcon } from '@kasuwa/ui';
import { useCreateNavItem, useDeleteNavItem, useNavigationTree } from '@/features/navigation/use-navigation';
import type { ViewDto } from '@/features/views/model';
import { FieldsList } from '@/features/views/toolbar';
import type { ViewState } from '@/features/views/view-state';
import type { FieldMetadata } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { useAccess } from './access';

export type OptionsMenuProps = {
  object: string;
  tenant: string;
  view: ViewDto;
  fields: FieldMetadata[];
  state: ViewState;
  setState: (fn: (s: ViewState) => ViewState) => void;
  trash: boolean;
  onToggleTrash: () => void;
  /** Number of selected rows; export then says "selection". */
  selected: number;
  onImport: () => void;
  onExport: () => void;
  /** Opens the full create form (the primary button adds an inline row). */
  onCreateForm?: () => void;
};

const GROUPABLE = ['SELECT', 'TEXT', 'BOOLEAN', 'RELATION', 'RATING', 'NUMBER'];

/** Pure: the menu's items. Exported for tests. */
export function buildOptionsItems(o: {
  t: (k: string, v?: Record<string, unknown>) => string;
  can: { import: boolean; export: boolean };
  type: ViewDto['type'];
  trash: boolean;
  selected: number;
  compact: boolean;
  groupBy: string | undefined;
  groupable: { value: string; label: string }[];
  isFavourite: boolean;
  on: { createForm?: () => void; import: () => void; export: () => void; trash: () => void; fields: () => void; group: (field: string | null) => void; compact: () => void; copy: () => void; favourite: () => void };
}): MenuItem[] {
  const { t, on } = o;
  const items: MenuItem[] = [];
  if (on.createForm) items.push({ label: t('createWithForm'), icon: <PlusIcon size={14} aria-hidden />, onSelect: on.createForm }, { type: 'separator' });
  if (o.can.import) items.push({ label: t('import'), icon: <UploadIcon size={14} aria-hidden />, onSelect: on.import });
  if (o.can.export) items.push({ label: o.selected ? t('exportSelection', { count: o.selected }) : t('exportView'), icon: <DownloadIcon size={14} aria-hidden />, onSelect: on.export });
  items.push({ type: 'separator' });
  items.push({ label: o.trash ? t('hideDeleted') : t('seeDeleted'), icon: o.trash ? <Undo2 size={14} aria-hidden /> : <TrashIcon size={14} aria-hidden />, onSelect: on.trash });
  if (!o.trash) {
    items.push({ type: 'separator' }, { type: 'label', label: t('viewOptions') });
    if (o.type === 'TABLE') items.push({ label: t('editFields'), icon: <TableIcon size={14} aria-hidden />, onSelect: on.fields });
    if (o.type === 'TABLE' || o.type === 'LIST') {
      items.push({
        label: t('groupBy'),
        icon: <Group size={14} aria-hidden />,
        children: [
          { label: o.groupBy ? t('noGrouping') : `${t('noGrouping')} ✓`, onSelect: () => on.group(null) },
          ...o.groupable.map<MenuItem>((g) => ({ label: g.value === o.groupBy ? `${g.label} ✓` : g.label, onSelect: () => on.group(g.value) })),
        ],
      });
    }
    if (o.type === 'TABLE') items.push({ label: o.compact ? t('compactOn') : t('compactOff'), icon: <Rows3 size={14} aria-hidden />, onSelect: on.compact });
    items.push({ type: 'separator' });
    items.push({ label: t('copyLink'), icon: <LinkIcon size={14} aria-hidden />, onSelect: on.copy });
    items.push({ label: o.isFavourite ? t('removeViewFavourite') : t('addViewFavourite'), icon: <Heart size={14} aria-hidden />, onSelect: on.favourite });
  }
  return items;
}

/** The "⋯" menu on an object index. */
export function ObjectOptionsMenu(p: OptionsMenuProps) {
  const t = useTranslations('actions');
  const { has, can } = useAccess();
  const nav = useNavigationTree();
  const createNav = useCreateNavItem();
  const removeNav = useDeleteNavItem();
  const [fieldsOpen, setFieldsOpen] = useState(false);

  const favNode = (nav.data?.personal ?? []).find((n) => n.type === 'VIEW' && n.target.viewId === p.view.id);
  const groupable = useMemo(() => p.fields.filter((f) => f.isActive && GROUPABLE.includes(f.type)).map((f) => ({ value: f.apiName, label: f.label })), [p.fields]);

  const link = () => `${window.location.origin}/${p.tenant}/objects/${p.object}?view=${p.view.id}`;
  const items = buildOptionsItems({
    t: (k, v) => t(k, v as never),
    can: { import: has('IMPORT_CSV') && can(p.object, 'create'), export: has('EXPORT_CSV') },
    type: p.view.type,
    trash: p.trash,
    selected: p.selected,
    compact: !!p.state.settings.compact,
    groupBy: p.state.groupBy[0]?.field,
    groupable,
    isFavourite: !!favNode,
    on: {
      createForm: p.onCreateForm,
      import: p.onImport,
      export: p.onExport,
      trash: p.onToggleTrash,
      fields: () => setFieldsOpen(true),
      group: (field) => p.setState((s) => ({ ...s, groupBy: field ? [{ field }] : [] })),
      compact: () => p.setState((s) => ({ ...s, settings: { ...s.settings, compact: !s.settings.compact } })),
      copy: () => {
        const done = () => notify.success(t('linkCopied'));
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link()).then(done, () => notify.error(new Error(t('linkCopyFailed'))));
        else notify.error(new Error(t('linkCopyFailed')));
      },
      favourite: () => {
        if (favNode) removeNav.mutate(favNode.id);
        else createNav.mutate({ type: 'VIEW', label: p.view.name, scope: 'member', target: { viewId: p.view.id, objectApiName: p.object } });
      },
    },
  });

  return (
    <>
      <DropdownMenu align="end" items={items} trigger={<IconButton label={t('options')} variant="ghost" className="!size-8 !rounded-[10px] text-slate-strong" icon={<MoreIcon size={16} />} />} />
      <Dialog open={fieldsOpen} onOpenChange={setFieldsOpen} title={t('editFields')} description={t('editFieldsHint')}>
        <FieldsList fields={p.fields} state={p.state} setState={p.setState} />
      </Dialog>
    </>
  );
}
