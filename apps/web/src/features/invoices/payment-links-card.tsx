'use client';

import { useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { Pill, monoCls, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { DCard } from '@/features/relay/detail-ui';
import type { PaymentLinkRow } from './payment-links.fixtures';
import { useCancelPaymentLink, usePaymentLinks } from './use-payment-links';

const TONE: Record<PaymentLinkRow['status'], PillTone> = { ACTIVE: 'jade', PAID: 'jade', CANCELLED: 'neutral', EXPIRED: 'neutral' };

/** The payment links made for an invoice, with "Cancel link" on the live ones so a customer cannot pay a stale amount. */
export function PaymentLinksCard({ invoiceId, canCancel }: { invoiceId: string; canCancel: boolean }) {
  const t = useTranslations('w24a.links');
  const f = useFormat();
  const confirm = useConfirm();
  const q = usePaymentLinks(invoiceId);
  const cancel = useCancelPaymentLink(invoiceId);
  const list = q.data ?? [];
  return (
    <DCard title={t('title')} gap={2}>
      {q.isPending ? <Skeleton className="h-12 w-full" /> : list.length === 0 ? <p className="m-0 text-md text-slate-strong">{t('none')}</p> : (
        <ul className="m-0 flex list-none flex-col p-0">
          {list.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 border-b border-divider py-3 text-[14px] last:border-b-0">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2"><span className={`${monoCls} truncate font-medium`}>{l.reference}</span><span className="text-[12px] text-slate">{t(`provider.${l.provider}`)}</span></span>
                <span className="text-[12px] text-slate">{t('created', { date: f.date(l.createdAt, 'medium') })}{l.expiresAt && l.status === 'ACTIVE' ? ` · ${t('expires', { date: f.date(l.expiresAt, 'medium') })}` : ''}</span>
              </span>
              <span className="font-semibold tabular-nums">{f.money(l.amount)}</span>
              <Pill tone={TONE[l.status]}>{t(`status.${l.status}`)}</Pill>
              {l.status === 'ACTIVE' && canCancel ? (
                <button type="button" className={relRowBtn} disabled={cancel.isPending} aria-label={t('cancelFor', { ref: l.reference })}
                  onClick={async () => { if (await confirm({ title: t('cancelConfirm', { ref: l.reference }), description: t('cancelHint'), confirmLabel: t('cancel'), danger: true })) cancel.mutate(l.id, { onSuccess: () => notify.success(t('cancelled')) }); }}>{t('cancel')}</button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </DCard>
  );
}
