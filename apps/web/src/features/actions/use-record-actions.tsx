'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { AssignIcon, BanIcon, DownloadIcon, EditIcon, PlayIcon, ReplyIcon, RotateCcwIcon, StarIcon, TrashIcon, type IconComponent, type MenuItem } from '@kasuwa/ui';
import { useFavourites } from '@/features/navigation/use-favourites';
import { useBulk } from '@/features/views/data';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, Filter } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { usePreferences } from '@/lib/preferences';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { useAccess } from './access';
import { availableActions, type ActionId } from './action-model';
import dynamic from 'next/dynamic';

// Dialogs mount only once chosen, so their code (and what they pull in) stays out of the page's first load.
const MergeDialog = dynamic(() => import('./dialogs').then((m) => m.MergeDialog), { ssr: false });
const WorkflowDialog = dynamic(() => import('./dialogs').then((m) => m.WorkflowDialog), { ssr: false });
const AssignOwnerDialog = dynamic(() => import('./dialogs').then((m) => m.AssignOwnerDialog), { ssr: false });

export type ActionDef = { id: ActionId; label: string; icon: IconComponent; danger?: boolean; run: () => void | Promise<void> };

export type RecordActionsOptions = {
  object: string;
  ids: string[];
  /** Total records the actions apply to (differs from ids.length for "all matching"). */
  count?: number;
  /** Server-side target for bulk delete when the selection is "all matching". */
  target?: { ids?: string[]; filter?: Filter };
  allMatching?: boolean;
  trash?: boolean;
  fields: FieldMetadata[];
  labelOf?: (id: string) => string;
  /** Called after an action succeeded (clear selection, leave the page...). */
  onDone?: () => void;
  onExport?: () => void;
  onSetField?: () => void;
};

/** One definition of the record/selection actions, rendered by the action bar, the context menu and the header menu. */
export function useRecordActions(o: RecordActionsOptions): { actions: ActionDef[]; dialogs: ReactNode; menuItems: MenuItem[] } {
  const t = useTranslations('actions');
  const tc = useTranslations('common');
  const confirm = useConfirm();
  const { confirmBulk } = usePreferences();
  const qc = useQueryClient();
  const bulk = useBulk(o.object);
  const fav = useFavourites();
  const { has, can } = useAccess();
  const [dialog, setDialog] = useState<'merge' | 'workflow' | 'owner' | null>(null);
  const count = o.count ?? o.ids.length;
  const hasOwnerField = o.fields.some((f) => f.apiName === 'ownerId');

  const ids = useMemo(
    () => availableActions({ count, allMatching: o.allMatching, trash: o.trash, hasOwnerField, has, can: (a) => can(o.object, a) }),
    [count, o.allMatching, o.trash, hasOwnerField, has, can, o.object],
  );

  const invalidate = () => qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', o.object) });
  const done = () => o.onDone?.();

  const run: Record<ActionId, () => void | Promise<void>> = {
    update: () => o.onSetField?.(),
    export: () => o.onExport?.(),
    assignOwner: () => setDialog('owner'),
    merge: () => setDialog('merge'),
    runWorkflow: () => setDialog('workflow'),
    favourite: () => {
      for (const id of o.ids) if (!fav.isFavourite(id)) fav.toggle({ object: o.object, recordId: id, label: o.labelOf?.(id) ?? id.slice(0, 8) });
      notify.success(t('favourited', { count: o.ids.length }));
    },
    delete: async () => {
      // Patterns 05: up to 50 records go to Trash with an undo toast; more (or "all matching") asks first.
      // App preferences > "Confirm before bulk edits over 50 records" decides whether the big ones ask first.
      const needsConfirm = confirmBulk && (!!o.target || o.allMatching || o.ids.length > 50);
      if (needsConfirm && !(await confirm({ title: t('deleteTitle', { count }), description: t('deleteBody'), confirmLabel: t('delete'), danger: true }))) return;
      try {
        const r = await bulk.remove.mutateAsync(o.target ?? { ids: o.ids });
        if (needsConfirm) notify.success(t('deleted', { count: r.succeeded }));
        else {
          const ids = o.ids;
          notify.undoable(t('deleted', { count: r.succeeded }), async () => {
            try { const back = await bulk.restore.mutateAsync(ids); notify.success(t('restored', { count: back.succeeded })); } catch (e) { notify.error(e); }
          }, tc('undo'));
        }
        done();
      } catch (e) {
        notify.error(e);
      }
    },
    restore: async () => {
      try {
        const r = await bulk.restore.mutateAsync(o.ids);
        notify.success(t('restored', { count: r.succeeded }));
        done();
      } catch (e) {
        notify.error(e);
      }
    },
    destroy: async () => {
      if (!(await confirm({ title: t('destroyTitle', { count }), description: t('destroyBody'), confirmLabel: t('destroy'), danger: true }))) return;
      const res = await Promise.allSettled(o.ids.map((id) => api.delete(`/records/${o.object}/${id}`, { query: { hard: true } })));
      const failed = res.filter((r) => r.status === 'rejected').length;
      await invalidate();
      if (failed) notify.error(new Error(t('destroyFailed', { count: failed })));
      else notify.success(t('destroyed', { count: o.ids.length }));
      done();
    },
  };

  const meta: Record<ActionId, { label: string; icon: IconComponent; danger?: boolean }> = {
    update: { label: t('update'), icon: EditIcon },
    assignOwner: { label: t('assignOwner'), icon: AssignIcon },
    favourite: { label: t('addToFavourites'), icon: StarIcon },
    merge: { label: t('merge'), icon: ReplyIcon },
    runWorkflow: { label: t('runWorkflow'), icon: PlayIcon },
    export: { label: t('export'), icon: DownloadIcon },
    delete: { label: t('delete'), icon: TrashIcon, danger: true },
    restore: { label: t('restore'), icon: RotateCcwIcon },
    destroy: { label: t('destroy'), icon: BanIcon, danger: true },
  };

  const actions = ids
    .filter((id) => (id === 'update' ? !!o.onSetField : id === 'export' ? !!o.onExport : true))
    .map<ActionDef>((id) => ({ id, ...meta[id], run: run[id] }));

  const menuItems = actions.map<MenuItem>((a) => {
    const I = a.icon;
    return { label: a.label, icon: <I size={14} aria-hidden />, danger: a.danger, onSelect: () => void a.run() };
  });

  const close = (v: boolean) => {
    if (!v) setDialog(null);
  };
  const dialogs = (
    <>
      {dialog === 'merge' && <MergeDialog open onOpenChange={close} object={o.object} ids={o.ids} onDone={done} />}
      {dialog === 'workflow' && <WorkflowDialog open onOpenChange={close} object={o.object} ids={o.ids} onDone={done} />}
      {dialog === 'owner' && <AssignOwnerDialog open onOpenChange={close} object={o.object} ids={o.ids} onDone={done} />}
    </>
  );
  return { actions, dialogs, menuItems };
}
