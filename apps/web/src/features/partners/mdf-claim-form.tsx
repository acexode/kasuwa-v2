'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Textarea } from '@kasuwa/ui';
import { errMessage } from '../portal/portal-context';
import { useClaimMdf } from './use-mdf-claim';

type Money = { amountMinor: string; currencyCode: string };

/** Partner portal: claim the money back for an approved activity, with proof of execution. */
export function MdfClaimForm({ id, approved, onDone }: { id: string; approved: Money; onDone: () => void }) {
  const t = useTranslations('w24cSales.claim');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const claim = useClaimMdf(id);
  const max = Number(approved.amountMinor) / 100;
  const value = Number(amount);
  const tooHigh = value > max;
  const valid = value > 0 && !tooHigh && files.length > 0;
  return (
    <Card className="flex flex-col gap-3">
      {claim.error && <Banner tone="danger">{errMessage(claim.error, t('failed'))}</Banner>}
      <Field label={t('amount', { max: max.toLocaleString(undefined, { style: 'currency', currency: approved.currencyCode, maximumFractionDigits: 0 }) })} error={tooHigh ? t('tooHigh') : undefined}>
        {(fid) => <Input id={fid} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
      </Field>
      <Field label={t('notes')}>{(fid) => <Textarea id={fid} rows={3} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />}</Field>
      <Field label={t('proof')} hint={t('proofHint')}>{(fid) => <input id={fid} type="file" multiple onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 20))} />}</Field>
      <div className="flex gap-2">
        <Button variant="primary" disabled={!valid} loading={claim.isPending}
          onClick={() => claim.mutate({ claimAmount: { amountMinor: String(Math.round(value * 100)), currencyCode: approved.currencyCode }, claimNotes: notes.trim() || undefined, evidenceFileIds: files.map((f) => f.name) }, { onSuccess: onDone })}>{t('submit')}</Button>
        <Button variant="secondary" onClick={onDone}>{t('cancel')}</Button>
      </div>
    </Card>
  );
}
