'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { PanelRight } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useLeaveGuard } from '@/lib/use-leave-guard';
import { Button, Field, Skeleton, CloseIcon, ExpandIcon } from '@kasuwa/ui';
import { FieldInput } from '@/features/fields/field-input';
import { createFields } from '@/features/fields/targets';
import { useObjectMeta, useRecord } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ItemResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { closeSidePanel, replaceSidePanel } from '@/shell/registry/side-panels';
import { recordDock } from '@/shell/side-panel-host';
import { useShortcut } from '@/shell/shortcuts';
import { useRecordNeighbours } from './record-nav';
import { RecordActionsBar } from './record-actions-bar';
import { RecordHeader } from './record-header';
import { labelOf } from '@/features/fields/titles';
import { RecordTabs, useRecordLayout } from './record-tabs';
import { LoadError } from '@/shell/load-error';
import { DuplicateWarning } from '@/features/w24d/records/duplicate-warning';

export type RecordPreviewProps = { object: string; id: string; tenant?: string };

/** Side-panel `record.preview`: header bar (kicker, position, dock, full page, close), then header, actions and the stacked record. */
export function RecordPreviewPanel({ object, id }: RecordPreviewProps) {
  const t = useTranslations('recordPage.ws');
  const tc = useTranslations('common');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const meta = useObjectMeta(object);
  const rec = useRecord(object, id);
  const layout = useRecordLayout(meta.data, rec.data);
  const nb = useRecordNeighbours(object, id);
  const docked = recordDock.use();
  const go = (to: string | null) => to && replaceSidePanel('record.preview', { object, id: to });
  useShortcut('j', () => go(nb.next), { description: t('panel.next'), scope: 'global', enabled: nb.index >= 0 });
  useShortcut('k', () => go(nb.prev), { description: t('panel.previous'), scope: 'global', enabled: nb.index >= 0 });
  const openFull = () => { closeSidePanel(); router.push(`/${tenant}/objects/${object}/${id}${nb.carry}`); };
  useShortcut('shift+enter', openFull, { description: t('panel.openFull'), scope: 'global' });

  const iconBtn = 'grid size-8 place-items-center rounded-lg text-slate-strong hover:bg-seg-track';
  const bar = (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-divider pl-5 pr-2">
      <span className="text-xs font-medium uppercase tracking-[0.06em] text-slate">{meta.data?.labelSingular ?? object}</span>
      {nb.index >= 0 && (
        <span className="ml-2.5 text-xs tabular-nums text-slate">
          {t('panel.position', { index: nb.index + 1, total: nb.total })} · <kbd className="rounded border border-ring-control px-1 font-mono text-[11px]">J</kbd> <kbd className="rounded border border-ring-control px-1 font-mono text-[11px]">K</kbd>
        </span>
      )}
      <span className="flex-1" />
      <button type="button" aria-label={t('panel.dock')} title={t('panel.dock')} aria-pressed={docked} onClick={() => recordDock.set((d) => !d)} className={docked ? 'grid size-8 place-items-center rounded-lg bg-jade-tint text-jade-text' : iconBtn}><PanelRight size={16} aria-hidden /></button>
      <button type="button" aria-label={`${t('panel.openFull')} · ⇧↵`} title={`${t('panel.openFull')} · ⇧↵`} onClick={openFull} className={iconBtn}><ExpandIcon size={16} aria-hidden /></button>
      <button type="button" aria-label={`${tc('close')} · esc`} title={`${tc('close')} · esc`} onClick={closeSidePanel} className={iconBtn}><CloseIcon size={16} aria-hidden /></button>
    </div>
  );

  if (meta.error || rec.error) return <>{bar}<LoadError error={meta.error ?? rec.error} onRetry={() => { void meta.refetch(); void rec.refetch(); }} variant="page" /></>;
  if (!meta.data || !rec.data || layout.isPending) return <>{bar}<div className="flex flex-col gap-3 px-5 py-4" aria-busy><Skeleton className="h-10 w-1/2" /><Skeleton className="h-32 w-full" /></div></>;
  const objectMeta = { ...meta.data, fields: meta.data.fields as FieldMetadata[] };
  return (
    <>
      {bar}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
        <RecordHeader object={object} objectMeta={objectMeta} recordId={id} record={rec.data} variant="panel" deleted={!!rec.data.deletedAt} />
        <RecordActionsBar compact object={object} id={id} label={labelOf(objectMeta, rec.data, id.slice(0, 8))} record={rec.data} fields={objectMeta.fields} deleted={!!rec.data.deletedAt} />
        <RecordTabs object={object} objectMeta={objectMeta} recordId={id} record={rec.data} layout={layout.data} stacked />
      </div>
    </>
  );
}

export type QuickCreateProps = { object: string; defaults?: Record<string, unknown> };

/** A field in a form: the typed editor stays mounted, and is rebuilt after each commit so it can commit again. */
function FormField({ field, value, onChange }: { field: FieldMetadata; value: unknown; onChange: (v: unknown) => void }) {
  const [gen, setGen] = useState(0);
  return (
    <Field label={field.label}>
      {() => <FieldInput key={gen} field={field} value={value} autoFocus={false} onCommit={(v) => { onChange(v); setGen((g) => g + 1); }} onCancel={() => setGen((g) => g + 1)} />}
    </Field>
  );
}

/** Side-panel `record.create`: required fields first, then the first few optional ones; creates the record and closes. */
export function QuickCreatePanel({ object, defaults }: QuickCreateProps) {
  const t = useTranslations('recordPage.record');
  const meta = useObjectMeta(object);
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>(defaults ?? {});
  const create = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<RecordRow>>(`/records/${object}`, Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined)))).data,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object, 'list') });
      notify.success(t('created'));
      closeSidePanel();
      return r;
    },
    onError: (e) => notify.error(e),
  });
  useLeaveGuard(JSON.stringify(values) !== JSON.stringify(defaults ?? {}) && !create.isSuccess);
  if (meta.error) return <LoadError error={meta.error} onRetry={() => void meta.refetch()} className="m-4" />;
  if (!meta.data) return <Skeleton className="m-4 h-40" />;
  const editable = createFields(meta.data.fields as FieldMetadata[]);
  const fields = [...editable.filter((f) => !f.isNullable), ...editable.filter((f) => f.isNullable).slice(0, 8)];
  return (
    <form
      className="flex flex-col gap-3 p-4"
      onSubmit={(e) => { e.preventDefault(); create.mutate(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); create.mutate(); } }}
      aria-label={t('quickCreate', { object: meta.data.labelSingular })}
    >
      {fields.map((f) => (
        <FormField key={f.id} field={f} value={values[f.apiName]} onChange={(v) => setValues((s) => ({ ...s, [f.apiName]: v }))} />
      ))}
      <DuplicateWarning object={object} record={values} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={closeSidePanel}>{t('cancel')}</Button>
        <Button type="submit" disabled={create.isPending}>{t('create')}</Button>
      </div>
    </form>
  );
}
