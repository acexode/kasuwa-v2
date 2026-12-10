'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, EmptyState, Skeleton } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { Pill, Surface } from '@/features/relay/relay-ui';
import { SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { useSettingsFlags } from '@/features/settings/nav/use-flags';
import { AsideCard, AsideNote } from '@/features/settings/you-ui';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { useLeadCapture, useRotateCaptureSecret } from './use-lead-capture';

const monoBox = 'flex min-h-10 items-center rounded-nav bg-surface-sunken px-3 font-mono text-[13px] break-all text-ink';

/** Settings → Lead capture: the address and secret an outside system (a phone provider, a form tool) uses to send a missed-call lead in. */
export function LeadCapturePage() {
  const t = useTranslations('w24cLeads.capture');
  const confirm = useConfirm();
  const flags = useSettingsFlags();
  const isAdmin = flags ? flags.has('SALES_ADMIN') : true;
  const q = useLeadCapture(isAdmin);
  const rotate = useRotateCaptureSecret();
  const [secret, setSecret] = useState<string | null>(null);
  const url = `${typeof window === 'undefined' ? '' : window.location.origin}/api/v1/public/leads/missed-call/${getTenant() ?? ''}`;

  const onRotate = async () => {
    const configured = q.data?.configured;
    const ok = await confirm({ title: t(configured ? 'rotateTitle' : 'createTitle'), description: t(configured ? 'rotateBody' : 'createBody'), confirmLabel: t(configured ? 'rotate' : 'create'), danger: !!configured });
    if (ok) rotate.mutate(undefined, { onSuccess: (r) => setSecret(r.secret) });
  };
  const copy = (text: string) => {
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => notify.success(t('copied')), (e) => notify.error(e));
    else notify.error(new Error(t('copyFailed')));
  };

  return (
    <SettingsPage wide title={t('title')} description={t('description')}
      aside={<AsideCard title={t('aside.title')}><AsideNote>{t('aside.body')}</AsideNote></AsideCard>}>
      {!isAdmin ? <Surface className="p-6"><EmptyState title={t('adminOnly')} /></Surface> : q.isPending ? <Skeleton className="h-40 w-full" /> : q.isError ? (
        <Surface className="p-6"><p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p></Surface>
      ) : (
        <>
          {secret && (
            <Banner tone="warning" title={t('copyNow')}>
              <code className="font-mono text-[13px] break-all">{secret}</code>
              <Button className="mt-2" size="sm" onClick={() => copy(secret)}>{t('copy')}</Button>
            </Banner>
          )}
          <SettingsCard>
            <SettingsBlock title={t('missed.title')} description={t('missed.hint')}>
              <div className="flex items-center gap-3">
                <Pill tone={q.data.configured ? 'jade' : 'neutral'}>{q.data.configured ? t('state.on') : t('state.off')}</Pill>
                <span className="text-[13px] text-slate">{q.data.configured ? t('source', { source: q.data.source.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) }) : t('notConfigured')}</span>
              </div>
              <div className="flex flex-col gap-1.5"><span className="text-[13px] font-medium">{t('webhook')}</span><span className={monoBox}>{url}</span></div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium">{t('secret')}</span>
                <span className={monoBox}>{q.data.configured ? q.data.secretHint : '—'}</span>
                <span className="text-[12px] text-slate">{t('secretHint', { header: 'x-kasuwa-hook-secret' })}</span>
              </div>
              <div><Button variant={q.data.configured ? 'secondary' : 'primary'} loading={rotate.isPending} onClick={() => void onRotate()}>{t(q.data.configured ? 'rotate' : 'create')}</Button></div>
            </SettingsBlock>
          </SettingsCard>
        </>
      )}
    </SettingsPage>
  );
}
