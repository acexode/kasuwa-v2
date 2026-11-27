'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Icon } from '@kasuwa/ui';
import { ICON_MAP } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { WidgetProps } from '@/features/layouts/types';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';

export type ButtonDef = { id: string; label: string; icon: string | null; actionType: 'URL' | 'WORKFLOW' | 'FUNCTION'; confirmMessage: string | null; openInNewTab: boolean; href: string | null };
type RunResult = { kind: 'url'; url: string; newTab: boolean } | { kind: 'workflow'; runIds: string[] } | { kind: 'function'; value: unknown };

/** Opens a result URL only if it is http(s), mailto, tel or an app path (the server already checks; this is defence in depth). */
export const safeHref = (u: string): boolean => /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i.test(u);

/**
 * Admin-defined buttons for an object. `recordId` for a record page, `recordIds` for a list selection. The server
 * decides which buttons are visible (expression) and re-checks on run.
 */
export function ButtonsBar({ object, placement, recordId, recordIds }: { object: string; placement: 'RECORD' | 'LIST'; recordId?: string; recordIds?: string[] }) {
  const t = useTranslations('buttons');
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({
    queryKey: qk(getTenant(), 'buttons', object, placement, recordId ?? null),
    queryFn: async () => (await api.get<{ data: ButtonDef[] }>('/buttons', { query: { object, placement, recordId } })).data,
    staleTime: 30_000,
  });
  if (!q.data?.length) return null;

  const run = async (b: ButtonDef) => {
    if (b.confirmMessage && !(await confirm({ title: b.label, description: b.confirmMessage }))) return;
    setBusy(b.id);
    try {
      const r = (await api.post<{ data: RunResult }>(`/buttons/${b.id}/run`, placement === 'RECORD' ? { recordId } : { recordIds })).data;
      if (r.kind === 'url') {
        if (!safeHref(r.url)) throw new Error(t('unsafe'));
        if (r.newTab) window.open(r.url, '_blank', 'noopener,noreferrer');
        else window.location.assign(r.url);
      } else if (r.kind === 'workflow') notify.success(t('workflowStarted', { count: r.runIds.length }));
      else notify.success(t('done'));
    } catch (e) {
      notify.error(e, t('failed'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('group')}>
      {q.data.map((b) => (
        <Button key={b.id} size="sm" loading={busy === b.id} disabled={placement === 'LIST' && !recordIds?.length} leftIcon={b.icon && ICON_MAP[b.icon] ? <Icon icon={ICON_MAP[b.icon]!} size={14} /> : undefined} onClick={() => void run(b)}>
          {b.label}
        </Button>
      ))}
    </div>
  );
}

/** Layout widget (custom widget name `custom-buttons`). */
export function ButtonsWidget({ object, recordId, editing }: WidgetProps) {
  return <div className="p-3">{editing ? null : <ButtonsBar object={object} placement="RECORD" recordId={recordId} />}</div>;
}
