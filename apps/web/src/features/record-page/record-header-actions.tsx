'use client';

import { useQuery } from '@tanstack/react-query';
import { Link2, MoreHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import { DropdownMenu, IconButton, type MenuItem } from '@kasuwa/ui';
import { useActionCommands } from '@/features/actions/use-action-commands';
import { useRecordActions } from '@/features/actions/use-record-actions';
import { useObjectMeta } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { BlueprintTransitionBar } from '@/features/workflows/blueprint-transition-bar';
import type { TransitionDef } from '@/features/workflows/api';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

/** Select fields of an object that have blueprint transitions configured (deduplicated, in field order). */
export function useBlueprintFields(object: string, fields: FieldMetadata[]): FieldMetadata[] {
  const defs = useQuery({
    queryKey: qk(getTenant(), 'wf', 'blueprint-fields', object),
    queryFn: async () => (await api.get<ListResponse<TransitionDef>>('/blueprint/transitions', { query: { object } })).data,
    staleTime: 60_000,
  });
  const gated = new Set((defs.data ?? []).map((d) => d.field));
  return fields.filter((f) => f.type === 'SELECT' && gated.has(f.apiName));
}

/** The AI buttons and the "⋯" record menu (delete, favourite, merge, workflows...) that live in the record header. */
export function RecordHeaderActions({ object, id, label, extraItems = [], readOnly }: { object: string; id: string; label: string; extraItems?: MenuItem[]; readOnly?: boolean }) {
  const t = useTranslations('actions');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const meta = useObjectMeta(object);
  const rec = useRecordActions({
    object, ids: [id], fields: meta.data?.fields ?? [], labelOf: () => label,
    onDone: () => router.push(`/${tenant}/objects/${object}`),
  });
  useActionCommands('record', rec.actions, 1, { object, ids: [id] });
  const items: MenuItem[] = [
    ...extraItems,
    ...(readOnly ? [] : rec.menuItems),
    { type: 'separator' },
    {
      label: t('copyLink'),
      icon: <Link2 size={14} aria-hidden />,
      onSelect: () => {
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(window.location.href).then(() => notify.success(t('linkCopied')), () => notify.error(new Error(t('linkCopyFailed'))));
        else notify.error(new Error(t('linkCopyFailed')));
      },
    },
  ];
  return (
    <div className="flex items-center gap-1">
      <DropdownMenu align="end" items={items} trigger={<IconButton label={t('recordMenu')} variant="secondary" data-record-more className="!size-9 !rounded-[10px]" icon={<MoreHorizontal size={16} />} />} />
      {rec.dialogs}
    </div>
  );
}

/** One transition bar per gated select field; renders nothing for objects without a blueprint. */
export function RecordBlueprintBars({ object, id, fields, onChanged }: { object: string; id: string; fields: FieldMetadata[]; onChanged?: () => void }) {
  const gated = useBlueprintFields(object, fields);
  if (!gated.length) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="blueprint-bars">
      {gated.map((f) => (
        <BlueprintTransitionBar
          key={f.id}
          object={object}
          recordId={id}
          field={f.apiName}
          optionLabels={Object.fromEntries((f.options ?? []).map((o) => [o.value, o.label]))}
          onChanged={onChanged}
        />
      ))}
    </div>
  );
}
