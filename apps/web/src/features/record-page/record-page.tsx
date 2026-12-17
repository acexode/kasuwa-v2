'use client';

import { usePlaceCall } from '@/lib/use-place-call';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Banner, Breadcrumb, ChevronRightIcon, Skeleton } from '@kasuwa/ui';
import { startEditing, stopEditing } from '@/features/layouts/editor-state';
import { useSaveLayout } from '@/features/layouts/use-layouts';
import { editorStore } from '@/features/layouts/editor-state';
import { useObjectMeta, useRecord } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useCommandScope } from '@/shell/registry/commands';
import { RecordNavControls } from './record-nav-controls';
import { useRecordNavView } from './record-nav';
import { ContactChips, VipBadge } from './contact-chips';
import { FollowButton } from './follow-button';
import { recordLabel } from './record-label';
import { RecordHeader } from './record-header';
import { RecordActionsBar } from './record-actions-bar';
import { DeletedBanner, MergedBanner, MobileActionBar, RecordSkeleton, RestrictedState } from './record-states';
import { phonesToList } from '@/features/fields/codec';
import { post } from '@/features/telephony/hooks';
import { RecordTabs, useRecordLayout } from './record-tabs';
import { RecordBlueprintBars } from './record-header-actions';
import type { FieldMetadata } from '@/lib/contracts';

// Only needed while editing the page layout.
const LayoutEditor = dynamic(() => import('@/features/layouts/layout-editor').then((m) => m.LayoutEditor), { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> });

export { recordLabel };

export function RecordPage({ object, id }: { object: string; id: string }) {
  const t = useTranslations('recordPage');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const meta = useObjectMeta(object);
  const rec = useRecord(object, id);
  const layout = useRecordLayout(meta.data, rec.data);
  const nav = useRecordNavView(object);
  const save = useSaveLayout();
  const place = usePlaceCall();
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

  const err = meta.error ?? rec.error;
  if (err) {
    if (err instanceof ApiError && err.status === 403) return <RestrictedState singular={meta.data?.labelSingular ?? object} listHref={`/${tenant}/objects/${object}`} />;
    return <Banner tone="danger" className="m-4">{err.message}</Banner>;
  }
  if (meta.isPending || rec.isPending || layout.isPending || !meta.data || !rec.data) return <RecordSkeleton />;

  const objectMeta = { ...meta.data, fields: meta.data.fields as FieldMetadata[] };
  const label = recordLabel(meta.data, rec.data, id.slice(0, 8));
  const ctx = { object, objectMeta, recordId: id, record: rec.data };
  const loaded = layout.data;
  const deleted = !!rec.data.deletedAt;
  const phoneField = objectMeta.fields.find((f) => f.type === 'PHONES');
  const phone = phoneField ? phonesToList(rec.data[phoneField.apiName])[0] : undefined;
  const call = () => { if (phone) place(phone, () => void post('/telephony/calls/click-to-call', { to: phone, ...(object === 'person' ? { personId: id } : {}) }).then(() => notify.success(t('ws.callPlaced')), (e) => notify.error(e))); };
  const mergedInto = typeof rec.data.mergedIntoId === 'string' ? rec.data.mergedIntoId : null;

  return (
    <div className="flex flex-col md:gap-5 md:px-8 md:pt-6 md:pb-8">
      <BreadcrumbSlot>
        <Breadcrumb
          navLabel={t('breadcrumb')}
          linkComponent={({ href, className, children }) => <Link href={href} className={className}>{children}</Link>}
          items={[{ label: meta.data.labelPlural, href: `/${tenant}/objects/${object}` }, ...(nav.view ? [{ label: nav.view.name, href: `/${tenant}/objects/${object}?view=${nav.view.id}` }] : []), { label }]}
        />
      </BreadcrumbSlot>

      <nav aria-label={t('breadcrumb')} className="hidden items-center gap-2 text-[13px] text-slate md:flex" data-testid="record-breadcrumb">
        <Link href={`/${tenant}/objects/${object}`} className="text-slate no-underline hover:underline">{meta.data.labelPlural}</Link>
        <ChevronRightIcon size={12} strokeWidth={2} aria-hidden />
        {nav.view && (
          <>
            <Link href={`/${tenant}/objects/${object}?view=${nav.view.id}`} className="text-slate no-underline hover:underline" data-testid="record-breadcrumb-view">{nav.view.name}</Link>
            <ChevronRightIcon size={12} strokeWidth={2} aria-hidden />
          </>
        )}
        <span aria-current="page" className="font-medium text-ink">{label}</span>
      </nav>

      <div className={deleted || mergedInto ? 'px-7 pt-4 max-md:px-4 md:p-0' : 'hidden'}>
        {deleted && <DeletedBanner singular={meta.data.labelSingular} deletedAt={String(rec.data.deletedAt)} onRestore={() => void restore()} />}
        {mergedInto && <MergedBanner singular={meta.data.labelSingular} object={object} intoId={mergedInto} />}
      </div>
      <RecordHeader
        object={object}
        objectMeta={objectMeta}
        recordId={id}
        record={rec.data}
        deleted={deleted}
        badge={object === 'person' ? <VipBadge personId={id} /> : undefined}
        chips={object === 'person' ? <ContactChips personId={id} /> : undefined}
        nav={(
          <span className="flex items-center gap-2">
            <RecordNavControls object={object} id={id} go={(to) => router.push(`/${tenant}/objects/${object}/${to}${nav.carry}`)} />
            {!deleted && <FollowButton object={object} id={id} />}
          </span>
        )}
        actions={(
          <RecordActionsBar
            object={object}
            id={id}
            label={label}
            record={rec.data}
            fields={objectMeta.fields}
            deleted={deleted}
            onCustomise={loaded && !draft ? () => startEditing(loaded, tabValue ?? undefined) : undefined}
          />
        )}
      />
      <div className="px-7 empty:hidden max-md:px-4 md:p-0">
        <RecordBlueprintBars object={object} id={id} fields={objectMeta.fields} onChanged={() => void rec.refetch()} />
      </div>

      {draft && loaded ? (
        <div className="px-7 py-4 max-md:px-4 md:p-0">
          <LayoutEditor
            ctx={ctx}
            saving={save.isPending}
            onCancel={stopEditing}
            onSave={() => save.mutate(draft, { onSuccess: () => { stopEditing(); notify.success(t('layout.saved')); }, onError: (e) => notify.error(e) })}
          />
        </div>
      ) : (
        <RecordTabs object={object} objectMeta={objectMeta} recordId={id} record={rec.data} layout={loaded} value={tabValue} onValueChange={setTabValue} />
      )}
      {!deleted && !draft && <MobileActionBar canCall={!!phone} canWhatsApp={object === 'person'} onCall={call} onMore={() => document.querySelector<HTMLElement>('[data-record-more]')?.click()} />}
    </div>
  );
}
