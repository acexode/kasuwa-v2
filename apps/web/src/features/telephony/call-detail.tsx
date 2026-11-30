'use client';

import { useTranslations } from 'next-intl';
import { Button, Card, Checkbox, Tag } from '@kasuwa/ui';
import { DispositionForm } from './disposition-form';
import { post, useAct, useGet } from './hooks';
import { RecordingPlayer } from './recording-player';
import type { CallRecord } from './types';

type Line = { speaker: 'agent' | 'customer'; text: string };

export function CallDetail({ call, onChanged }: { call: CallRecord; onChanged?: () => void }) {
  const t = useTranslations('telephony');
  const transcript = useGet<Line[]>(`/telephony/calls/${call.id}/transcript`);
  const hold = useAct((on: boolean) => post(`/telephony/calls/${call.id}/legal-hold`, { hold: on }), { success: t('detail.holdSaved'), onDone: onChanged });
  const review = useAct(() => post<{ requested: boolean }>(`/qa/calls/${call.id}/request-review`, {}), { success: t('detail.reviewRequested') });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Tag color={call.direction === 'INBOUND' ? 'blue' : 'purple'}>{t(`direction.${call.direction}`)}</Tag>
        <span>{call.fromNumber ?? '—'} → {call.toNumber ?? '—'}</span>
        {call.dispositionLabel && <Tag color="green">{call.dispositionLabel}</Tag>}
      </div>
      {call.recordingRef && <Card><h3 className="mb-2 font-medium">{t('detail.recording')}</h3><RecordingPlayer callId={call.id} /></Card>}
      <Card>
        <h3 className="mb-2 font-medium">{t('detail.transcript')}</h3>
        {transcript.data?.length ? (
          <ul className="flex flex-col gap-1 text-sm">{transcript.data.map((l, i) => <li key={i}><strong>{t(`speaker.${l.speaker}`)}:</strong> {l.text}</li>)}</ul>
        ) : <p className="text-sm text-fg-muted">{t('detail.noTranscript')}</p>}
      </Card>
      <Card><h3 className="mb-2 font-medium">{t('detail.outcome')}</h3><DispositionForm callId={call.id} onSaved={onChanged} /></Card>
      <div><Button variant="ghost" loading={review.isPending} onClick={() => review.mutate(undefined)}>{t('detail.requestReview')}</Button></div>
      <Checkbox checked={call.legalHold} onCheckedChange={(v) => hold.mutate(v === true)} label={t('detail.legalHold')} />
    </div>
  );
}
