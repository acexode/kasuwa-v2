'use client';

import { useTranslations } from 'next-intl';
import { Button, Card, Tag } from '@kasuwa/ui';
import { post, useAct } from '@/features/telephony/hooks';
import { api } from '@/lib/api';

export type ClientApproval = { required: boolean; status: 'none' | 'pending' | 'approved' | 'rejected'; version: number | null; submittedAt: string | null; decidedAt: string | null; comment: string | null };

const COLOR = { none: 'gray', pending: 'amber', approved: 'green', rejected: 'red' } as const;

/** The state tag shown in the script list and on the script page. Nothing renders for scripts that never needed approval. */
export function ApprovalTag({ approval }: { approval?: ClientApproval }) {
  const t = useTranslations('scripting.approval');
  if (!approval?.required) return null;
  return <Tag color={COLOR[approval.status]}>{t(approval.status)}</Tag>;
}

/** Internal view of the client's decision on a programme script, with the buttons to ask for (or stop asking for) approval. */
export function ClientApprovalCard({ scriptId, programmeId, approval }: { scriptId: string; programmeId: string | null; approval?: ClientApproval }) {
  const t = useTranslations('scripting.approval');
  const send = useAct(() => post(`/scripts/${scriptId}/client-approval`, {}), { success: t('sent') });
  const clear = useAct(() => api.delete(`/scripts/${scriptId}/client-approval`), { success: t('cleared') });
  const status = approval?.required ? approval.status : 'none';
  return (
    <Card className="flex flex-col gap-2" data-testid="client-approval">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-md font-semibold">{t('title')}</h2>
        <Tag color={COLOR[status]}>{t(status)}</Tag>
        {approval?.required && approval.version !== null && <Tag>{t('version', { v: approval.version })}</Tag>}
      </div>
      {approval?.comment && <p className="text-base">{t('comment', { comment: approval.comment })}</p>}
      {!programmeId ? <p className="text-sm text-fg-muted">{t('needsProgramme')}</p> : <p className="text-sm text-fg-muted">{t('hint')}</p>}
      {programmeId && (
        <div className="flex gap-2">
          <Button variant="primary" loading={send.isPending} disabled={status === 'pending'} onClick={() => send.mutate(undefined)}>{approval?.required ? t('sendLatest') : t('send')}</Button>
          {approval?.required && <Button loading={clear.isPending} onClick={() => clear.mutate(undefined)}>{t('clear')}</Button>}
        </div>
      )}
    </Card>
  );
}
