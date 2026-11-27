'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Button, Skeleton } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useObjectMeta } from '@/features/objects/use-object';
import { flattenPages, usePatchRecord, useRecordList } from '@/features/views/data';
import type { ViewDto } from '@/features/views/model';
import { TableView } from '@/features/views/table-view';
import { initialState, type ViewState } from '@/features/views/view-state';
import type { FieldMetadata, Filter } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { openSidePanel } from '@/shell/registry/side-panels';

const SYNTHETIC_VIEW = { id: 'related', objectId: '', name: '', type: 'TABLE', icon: null, position: 0, visibility: 'PRIVATE', ownerMemberId: null, sharedWith: { roles: [], teams: [], programmes: [] }, filter: {}, sorts: [], groupBy: [], settings: {}, isDefault: false, fields: [] } as ViewDto;

/** Initial column set: the configured field names (in order), otherwise the table's default columns. */
export function relatedState(fields: FieldMetadata[], columns: string[]): ViewState {
  const base = initialState(SYNTHETIC_VIEW, fields, null);
  if (!columns.length) return base;
  const order = new Map(columns.map((c, i) => [c, i]));
  const byId = new Map(fields.map((f) => [f.id, f]));
  const apiOf = (id: string) => byId.get(id)?.apiName ?? '';
  const picked = base.fields.filter((vf) => order.has(apiOf(vf.fieldId))).sort((a, b) => order.get(apiOf(a.fieldId))! - order.get(apiOf(b.fieldId))!);
  const rest = base.fields.filter((vf) => !picked.includes(vf));
  return {
    ...base,
    fields: [...picked.map((vf, i) => ({ ...vf, position: i, isVisible: true })), ...rest.map((vf, i) => ({ ...vf, position: picked.length + i, isVisible: false }))],
  };
}

function RelatedTable({ object, relationField, recordId, fields, columns }: { object: string; relationField: string; recordId: string; fields: FieldMetadata[]; columns: string[] }) {
  const t = useTranslations('recordPage.related');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const [state, setState] = useState<ViewState>(() => relatedState(fields, columns));
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const filter = useMemo<Filter>(() => ({ [relationField]: { eq: recordId } }), [relationField, recordId]);
  const list = useRecordList(object, { filter, sort: state.sorts, limit: 50 });
  const patch = usePatchRecord(object);
  const rows = flattenPages(list.data);
  const total = list.data?.pages[0]?.totalCount ?? rows.length;

  return (
    <div className="flex flex-col gap-2" data-testid="related-table">
      <div className="flex items-center justify-between">
        <span className="text-sm text-fg-muted">{t('count', { count: total })}</span>
        <Button size="sm" variant="secondary" leftIcon={<Plus size={14} />} onClick={() => openSidePanel('record.create', { object, defaults: { [relationField]: recordId } })}>{t('new')}</Button>
      </div>
      {list.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="flex" style={{ height: Math.min(360, 32 * (rows.length + 2) + 8) }}>
          <TableView
            ariaLabel={t('table', { object })}
            fields={fields}
            state={state}
            setState={(fn) => setState(fn)}
            rows={rows}
            loading={list.isFetchingNextPage}
            onEndReached={() => { if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage(); }}
            selection={selection}
            onSelectionChange={setSelection}
            onOpenRecord={(r) => router.push(`/${tenant}/objects/${object}/${r.id}`)}
            onPatch={(r, p) => patch.mutate({ id: r.id, patch: p, updatedAt: r.updatedAt }, { onError: (e) => notify.error(e) })}
            empty={<p className="p-3 text-sm text-fg-muted">{t('empty')}</p>}
          />
        </div>
      )}
    </div>
  );
}

/** RELATED_TABLE: records of `config.object` whose `config.relationField` points at this record, in the S2 table. */
export function RelatedTableWidget({ widget, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.related');
  const object = String(widget.config.object ?? '');
  const relationField = String(widget.config.relationField ?? '');
  const meta = useObjectMeta(object);
  if (!object || !relationField) return <p className="text-sm text-fg-muted">{t('configure')}</p>;
  if (editing) return <p className="text-sm text-fg-muted">{t('editing', { object })}</p>;
  if (meta.isPending) return <Skeleton className="h-24 w-full" />;
  if (!meta.data) return <p className="text-sm text-danger">{t('unknownObject', { object })}</p>;
  const columns = String(widget.config.columns ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return <RelatedTable key={`${object}.${relationField}`} object={object} relationField={relationField} recordId={recordId} fields={meta.data.fields as FieldMetadata[]} columns={columns} />;
}
