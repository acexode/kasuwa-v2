'use client';

import { useTranslations } from 'next-intl';
import { Button, CallIcon } from '@kasuwa/ui';
import { usePlaceCall } from '@/lib/use-place-call';
import { post, useAct } from './hooks';

export type CallTarget = { to: string; personId?: string; leadId?: string; ticketId?: string; opportunityId?: string; companyId?: string };

/** Places a call through the connected telephony platform. Drop it next to any phone number; link the record with the ids. */
export function ClickToCallButton({ target, label, onPlaced }: { target: CallTarget; label?: string; onPlaced?: (callId: string) => void }) {
  const t = useTranslations('telephony.dial');
  const call = useAct(() => post<{ callId: string }>('/telephony/calls/click-to-call', target), { success: t('placed'), onDone: (r) => onPlaced?.(r.callId) });
  const place = usePlaceCall();
  return (
    <Button size="sm" variant="secondary" leftIcon={<CallIcon size={14} />} loading={call.isPending} onClick={() => place(target.to, () => call.mutate(undefined))} aria-label={label ?? t('callNumber', { number: target.to })}>
      {label ?? t('call')}
    </Button>
  );
}
