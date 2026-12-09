'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, PaperPlaneIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { LabelledSelect } from '@/features/settings/you-ui';
import { useData, useDo } from './hooks';

type Summary = { pending: number; confirmed: number; failed: number; available: boolean };
type Result = { requested: number; sent: number; skippedNoAddress: number; alreadyConsented: number; failed: number };
const CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP'] as const;

/** Double opt-in: ask everyone with no consent record to confirm. Only a confirmed link writes the consent. */
export function OptinPanel({ withoutConsent }: { withoutConsent: number }) {
  const t = useTranslations('settingsCompliance');
  const tw = useTranslations('w23d.optin');
  const sum = useData<Summary>('/consent/optin-summary').data;
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<(typeof CHANNELS)[number]>('EMAIL');
  const [result, setResult] = useState<Result | null>(null);
  const send = useDo(() => api.post<{ data: Result }>('/consent/optin-requests', { channel }), { onDone: (r) => setResult((r as { data: Result }).data) });
  const close = (v: boolean) => { setOpen(v); if (!v) setResult(null); };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={sum?.available === false} className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-nav border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50">
        <PaperPlaneIcon size={16} aria-hidden />
        {t('consent.optInRequest', { count: withoutConsent })}
      </button>
      {sum?.available === false ? <span className="text-[12px] text-slate">{tw('setup')}</span> : null}
      {sum && (sum.pending || sum.confirmed || sum.failed) ? <span className="text-[12px] text-slate">{tw('status', { pending: sum.pending, confirmed: sum.confirmed, failed: sum.failed })}</span> : null}
      <Dialog
        open={open}
        onOpenChange={close}
        title={tw('title')}
        footer={result ? <Button variant="primary" onClick={() => close(false)}>{tw('done')}</Button> : <Button variant="primary" loading={send.isPending} onClick={() => send.mutate(undefined)}>{tw('send')}</Button>}
      >
        {result ? (
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[14px]" role="status">
            <li>{tw('sent', { count: result.sent })}</li>
            {result.skippedNoAddress ? <li className="text-slate">{tw('noAddress', { count: result.skippedNoAddress })}</li> : null}
            {result.alreadyConsented ? <li className="text-slate">{tw('already', { count: result.alreadyConsented })}</li> : null}
            {result.failed ? <li className="text-danger">{tw('failed', { count: result.failed })}</li> : null}
          </ul>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-[13px] text-slate">{tw('explain')}</p>
            <LabelledSelect label={tw('channel')} value={channel} options={CHANNELS.map((c) => ({ value: c, label: tw(`channels.${c}`) }))} onValueChange={(v) => setChannel(v as (typeof CHANNELS)[number])} />
          </div>
        )}
      </Dialog>
    </>
  );
}
