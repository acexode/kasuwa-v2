'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useAccess } from '@/features/actions/access';
import { rpBtn, rpBtnPrimary } from './rp-ui';

export type PoStatus = 'DRAFT' | 'SENT' | 'RECEIVED' | 'CANCELLED';
/** Mirrors BillingService.setPurchaseOrderStatus: SENT from DRAFT, RECEIVED from SENT, CANCELLED from DRAFT or SENT. */
export const PO_NEXT: Record<PoStatus, Exclude<PoStatus, 'DRAFT'>[]> = { DRAFT: ['SENT', 'CANCELLED'], SENT: ['RECEIVED', 'CANCELLED'], RECEIVED: [], CANCELLED: [] };

/** POST /purchase-orders/:id/status { status } (purchaseOrder update access); the server checks the move and answers the updated order. */
export function useSetPurchaseOrderStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (status: Exclude<PoStatus, 'DRAFT'>) => { await api.post(`/purchase-orders/${id}/status`, { status }); return { status }; },
    onSuccess: () => qc.invalidateQueries({ predicate: (q) => JSON.stringify(q.queryKey).includes(id) }),
    onError: (e) => notify.error(e),
  });
}

/** Header buttons that move a purchase order along: mark as sent, mark as received, or cancel it. */
export function PurchaseOrderStatusActions({ id, status }: { id: string; status: string }) {
  const t = useTranslations('w24a.po');
  const confirm = useConfirm();
  const { can } = useAccess();
  const set = useSetPurchaseOrderStatus(id);
  const [moved, setMoved] = useState<PoStatus | null>(null);
  const current = (moved ?? status) as PoStatus;
  const next = PO_NEXT[current] ?? [];
  if (!next.length || !can('purchaseOrder', 'update')) return null;
  const run = (to: Exclude<PoStatus, 'DRAFT'>) => set.mutate(to, { onSuccess: () => { setMoved(to); notify.success(t(`done.${to}`)); } });
  return (
    <>
      {next.filter((n) => n !== 'CANCELLED').map((n) => (
        <button key={n} type="button" disabled={set.isPending} className={rpBtnPrimary} onClick={() => run(n)}>{t(`action.${n}`)}</button>
      ))}
      {next.includes('CANCELLED') && (
        <button type="button" disabled={set.isPending} className={rpBtn} onClick={async () => { if (await confirm({ title: t('cancelConfirm'), description: t('cancelHint'), confirmLabel: t('action.CANCELLED'), danger: true })) run('CANCELLED'); }}>{t('action.CANCELLED')}</button>
      )}
    </>
  );
}
