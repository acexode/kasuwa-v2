'use client';

import { ChevronLeft, ChevronRight, LayoutPanelLeft, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Avatar, Banner, Breadcrumb, Button, getIcon, IconButton, Skeleton, Tabs } from '@kasuwa/ui';
import { LayoutEditor } from '@/features/layouts/layout-editor';
import { startEditing, stopEditing } from '@/features/layouts/editor-state';
import { useRecordTypes, useResolvedLayout, useSaveLayout } from '@/features/layouts/use-layouts';
import { editorStore } from '@/features/layouts/editor-state';
import { WidgetGrid } from '@/features/layouts/widget-grid';
import { useFavourites } from '@/features/navigation/use-favourites';
import { useObjectMeta, useRecord } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { useCommandScope } from '@/shell/registry/commands';
import { useRecordNeighbours } from './record-nav';
import { recordLabel } from './record-label';
import { RecordBlueprintBars, RecordHeaderActions } from './record-header-actions';
import type { FieldMetadata } from '@/lib/contracts';

export { recordLabel };

export function RecordPage({ object, id }: { object: string; id: string }) {
  const t = useTranslations('recordPage');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const meta = useObjectMeta(object);
  const rec = useRecord(object, id);
  // A record that carries a record type is shown with the layout assigned to that type.
  const typeName = typeof rec.data?.recordType === 'string' ? rec.data.recordType : null;
  const types = useRecordTypes(meta.data?.id, !!typeName);
  const typeId = typeName ? types.data?.find((x) => x.apiName === typeName)?.id : undefined;
  const layout = useResolvedLayout(meta.data?.id, typeId, !typeName || !types.isPending);
  const save = useSaveLayout();
  const nb = useRecordNeighbours(object, id);
  const fav = useFavourites();
  const [tabValue, setTabValue] = useState<string | null>(null);
  const draft = editorStore.use().draft;
  useCommandScope('record');

  if (meta.error || rec.error) return <Banner tone="danger" className="m-4">{(meta.error ?? rec.error)!.message}</Banner>;
  if (meta.isPending || rec.isPending || layout.isPending || !meta.data || !rec.data) {
    return <div className="flex flex-col gap-3 p-4" aria-busy><Skeleton className="h-10 w-1/2" /><Skeleton className="h-40 w-full" /></div>;
  }

  const objectMeta = { ...meta.data, fields: meta.data.fields as FieldMetadata[] };
  const label = recordLabel(meta.data, rec.data, id.slice(0, 8));
  const Icon = getIcon(meta.data.icon ?? undefined);
  const ctx = { object, objectMeta, recordId: id, record: rec.data };
  const loaded = layout.data;
  const go = (to: string | null) => to && router.push(`/${tenant}/objects/${object}/${to}`);
  const isFav = fav.isFavourite(id);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-2">
      <BreadcrumbSlot>
        <Breadcrumb
          navLabel={t('breadcrumb')}
          linkComponent={({ href, className, children }) => <Link href={href} className={className}>{children}</Link>}
          items={[{ label: meta.data.labelPlural, href: `/${tenant}/objects/${object}` }, { label }]}
        />
      </BreadcrumbSlot>
      <PageActions>
        {nb.index >= 0 && (
          <span className="flex items-center gap-1" aria-label={t('record.position', { index: nb.index + 1, total: nb.total })}>
            <IconButton size="sm" variant="ghost" label={t('record.previous')} icon={<ChevronLeft size={14} />} disabled={!nb.prev} onClick={() => go(nb.prev)} />
            <span className="text-xs text-fg-muted">{nb.index + 1}/{nb.total}</span>
            <IconButton size="sm" variant="ghost" label={t('record.next')} icon={<ChevronRight size={14} />} disabled={!nb.next} onClick={() => go(nb.next)} />
          </span>
        )}
      </PageActions>

      <header className="flex items-center gap-3">
        {meta.data.icon ? <span className="grid size-10 place-items-center rounded bg-surface-active"><Icon size={20} aria-hidden /></span> : <Avatar name={label} size="lg" />}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold">{label}</h1>
          <p className="text-sm text-fg-muted">{meta.data.labelSingular}</p>
        </div>
        <IconButton
          label={isFav ? t('record.unfavourite') : t('record.favourite')}
          aria-pressed={isFav}
          variant="ghost"
          icon={<Star size={16} className={isFav ? 'fill-current text-warning' : ''} />}
          onClick={() => fav.toggle({ object, recordId: id, label })}
        />
        <RecordHeaderActions object={object} id={id} label={label} />
        {loaded && !draft && (
          <Button size="sm" variant="secondary" leftIcon={<LayoutPanelLeft size={14} />} onClick={() => startEditing(loaded, tabValue ?? undefined)}>
            {t('layout.customise')}
          </Button>
        )}
      </header>
      <RecordBlueprintBars object={object} id={id} fields={objectMeta.fields} onChanged={() => void rec.refetch()} />

      {draft && loaded ? (
        <LayoutEditor
          ctx={ctx}
          saving={save.isPending}
          onCancel={stopEditing}
          onSave={() => save.mutate(draft, { onSuccess: () => { stopEditing(); notify.success(t('layout.saved')); }, onError: (e) => notify.error(e) })}
        />
      ) : loaded && loaded.tabs.length ? (
        <Tabs
          value={tabValue && loaded.tabs.some((x) => x.id === tabValue) ? tabValue : loaded.tabs[0]!.id}
          onValueChange={setTabValue}
          items={loaded.tabs.map((tab) => ({ value: tab.id, label: tab.title, content: <WidgetGrid tab={tab} ctx={ctx} /> }))}
        />
      ) : (
        <Banner tone="info">{t('layout.none')}</Banner>
      )}
    </div>
  );
}
