'use client';

import { LayoutPanelLeft, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Banner, Breadcrumb, Button, IconButton, Skeleton } from '@kasuwa/ui';
import { LayoutEditor } from '@/features/layouts/layout-editor';
import { startEditing, stopEditing } from '@/features/layouts/editor-state';
import { useSaveLayout } from '@/features/layouts/use-layouts';
import { editorStore } from '@/features/layouts/editor-state';
import { useFavourites } from '@/features/navigation/use-favourites';
import { useObjectMeta, useRecord } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { useCommandScope } from '@/shell/registry/commands';
import { RecordNavControls } from './record-nav-controls';
import { recordLabel } from './record-label';
import { RecordHeader } from './record-header';
import { RecordTabs, useRecordLayout } from './record-tabs';
import { RecordBlueprintBars, RecordHeaderActions } from './record-header-actions';
import type { FieldMetadata } from '@/lib/contracts';

export { recordLabel };

export function RecordPage({ object, id }: { object: string; id: string }) {
  const t = useTranslations('recordPage');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const meta = useObjectMeta(object);
  const rec = useRecord(object, id);
  const layout = useRecordLayout(meta.data, rec.data);
  const save = useSaveLayout();
  const fav = useFavourites();
  const [tabValue, setTabValue] = useState<string | null>(null);
  const draft = editorStore.use().draft;
  useCommandScope('record');
  const restore = async () => {
    try {
      await api.post(`/bulk/${object}/restore`, { ids: [id] });
      void rec.refetch();
    } catch (e) {
      notify.error(e);
    }
  };

  if (meta.error || rec.error) return <Banner tone="danger" className="m-4">{(meta.error ?? rec.error)!.message}</Banner>;
  if (meta.isPending || rec.isPending || layout.isPending || !meta.data || !rec.data) {
    return <div className="flex flex-col gap-3 p-4" aria-busy><Skeleton className="h-10 w-1/2" /><Skeleton className="h-40 w-full" /></div>;
  }

  const objectMeta = { ...meta.data, fields: meta.data.fields as FieldMetadata[] };
  const label = recordLabel(meta.data, rec.data, id.slice(0, 8));
  const ctx = { object, objectMeta, recordId: id, record: rec.data };
  const loaded = layout.data;
  const isFav = fav.isFavourite(id);

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-4 md:px-7">
      <BreadcrumbSlot>
        <Breadcrumb
          navLabel={t('breadcrumb')}
          linkComponent={({ href, className, children }) => <Link href={href} className={className}>{children}</Link>}
          items={[{ label: meta.data.labelPlural, href: `/${tenant}/objects/${object}` }, { label }]}
        />
      </BreadcrumbSlot>
      <PageActions>
        <RecordNavControls object={object} id={id} go={(to) => router.push(`/${tenant}/objects/${object}/${to}`)} />
      </PageActions>

      {rec.data.deletedAt ? (
        <Banner tone="warning" title={t('deleted.title')} action={<Button size="sm" variant="secondary" onClick={() => void restore()}>{t('deleted.restore')}</Button>}>
          {t('deleted.hint')}
        </Banner>
      ) : null}
      <RecordHeader
        object={object}
        objectMeta={objectMeta}
        recordId={id}
        record={rec.data}
        actions={(
          <div className="flex items-center gap-1">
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
          </div>
        )}
      />
      <RecordBlueprintBars object={object} id={id} fields={objectMeta.fields} onChanged={() => void rec.refetch()} />

      {draft && loaded ? (
        <LayoutEditor
          ctx={ctx}
          saving={save.isPending}
          onCancel={stopEditing}
          onSave={() => save.mutate(draft, { onSuccess: () => { stopEditing(); notify.success(t('layout.saved')); }, onError: (e) => notify.error(e) })}
        />
      ) : (
        <RecordTabs object={object} objectMeta={objectMeta} recordId={id} record={rec.data} layout={loaded} value={tabValue} onValueChange={setTabValue} />
      )}
    </div>
  );
}
