'use client';

import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useMemo } from 'react';
import { Banner, Breadcrumb, Button, DataGrid, EmptyState, Skeleton, type GridColumn } from '@kasuwa/ui';
import type { RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { openSidePanel } from '@/shell/registry/side-panels';
import { renderValue } from './render-value';
import { useObjectMeta, useRecords } from './use-object';

/** PLACEHOLDER list page: wave 2 (S2) replaces it with the real table/kanban view engine. */
export function ObjectListPage({ object }: { object: string }) {
  const t = useTranslations('objects');
  const { tenant } = useParams<{ tenant: string }>();
  const fmt = useFormat();
  const meta = useObjectMeta(object);
  const records = useRecords(object);
  const rows = useMemo(() => records.data?.pages.flatMap((p) => p.data) ?? [], [records.data]);

  const columns = useMemo<GridColumn<RecordRow>[]>(
    () =>
      (meta.data?.fields ?? [])
        .filter((f) => !['POSITION', 'RICH_TEXT', 'RAW_JSON', 'MORPH_RELATION', 'RELATION', 'FILES', 'ARRAY'].includes(f.type))
        .slice(0, 12)
        .map((f) => ({ id: f.apiName, header: f.label, width: 180, cell: ({ row }) => renderValue(f, row[f.apiName], fmt) })),
    [meta.data, fmt],
  );

  const title = meta.data?.labelPlural ?? object;
  const error = meta.error ?? records.error;

  return (
    <div className="flex h-full flex-col">
      <BreadcrumbSlot>
        <Breadcrumb items={[{ label: title }]} navLabel={t('breadcrumb')} />
      </BreadcrumbSlot>
      <PageActions>
        <Button variant="primary" size="sm" disabled>
          {t('newRecord')}
        </Button>
      </PageActions>
      {error ? (
        <div className="p-4"><Banner tone="danger" title={t('loadError')}>{error.message}</Banner></div>
      ) : meta.isPending || records.isPending ? (
        <div className="flex flex-col gap-2 p-4" aria-busy>
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}
        </div>
      ) : meta.data === null ? (
        <EmptyState title={t('unknownObject', { object })} />
      ) : (
        <DataGrid
          aria-label={title}
          className="min-h-0 flex-1"
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          onEndReached={() => records.hasNextPage && !records.isFetchingNextPage && void records.fetchNextPage()}
          onCellActivate={(_p, row) => openSidePanel('record.preview', { object, id: row.id, tenant })}
          onRowClick={(row) => openSidePanel('record.preview', { object, id: row.id, tenant })}
          empty={<EmptyState title={t('empty', { object: title })} description={t('emptyHint')} />}
        />
      )}
    </div>
  );
}
