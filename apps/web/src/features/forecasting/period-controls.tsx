'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ChevronDownIcon, DateTimePicker, Dialog, DropdownMenu, Field } from '@kasuwa/ui';
import { relChip } from '@/features/relay/relay-ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useRemindOwners, useSetLockTime } from './use-period-controls';
import { whenText } from './lock-format';

type Props = { periodId: string; periodName: string; lockAt: string; custom: boolean; locked: boolean; notSubmitted: number };

function LockTimeDialog({ periodId, periodName, lockAt, custom, onClose }: Pick<Props, 'periodId' | 'periodName' | 'lockAt' | 'custom'> & { onClose: () => void }) {
  const t = useTranslations('w24cSales.lockTime');
  const f = useFormat();
  const [value, setValue] = useState<string | null>(lockAt);
  const save = useSetLockTime(periodId, lockAt);
  const apply = (next: string | null) => save.mutate(next, { onSuccess: () => { notify.success(t(next ? 'saved' : 'reset')); onClose(); } });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('title', { period: periodName })} description={t('hint')} closeLabel={t('close')}
      footer={<>{custom && <Button variant="ghost" disabled={save.isPending} onClick={() => apply(null)}>{t('useDefault')}</Button>}<Button variant="primary" disabled={!value || save.isPending} onClick={() => apply(value)}>{t('save')}</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label={t('lockAt')} hint={t('current', { when: whenText(lockAt, f.timeZone, f.locale), kind: t(custom ? 'custom' : 'default') })}>{(id) => <DateTimePicker id={id} value={value} onValueChange={setValue} locale={f.locale} />}</Field>
      </div>
    </Dialog>
  );
}

/** "Manage period" menu on the forecast: nudge the reps who have not submitted, or choose when the period locks. Managers only. */
export function PeriodControls(p: Props) {
  const t = useTranslations('w24cSales.period');
  const confirm = useConfirm();
  const remind = useRemindOwners(p.periodId, p.notSubmitted);
  const [lockOpen, setLockOpen] = useState(false);
  const onRemind = async () => {
    const ok = await confirm({ title: t('remindTitle', { count: p.notSubmitted }), description: t('remindBody'), confirmLabel: t('remindConfirm') });
    if (ok) remind.mutate(undefined, { onSuccess: (r) => notify.success(t('reminded', { count: r.reminded })) });
  };
  return (
    <>
      <DropdownMenu
        align="end"
        trigger={<button type="button" className={relChip} aria-label={t('menu')}>{t('menu')}<ChevronDownIcon size={12} aria-hidden /></button>}
        items={[
          { label: t('remind', { count: p.notSubmitted }), disabled: p.locked || p.notSubmitted === 0, onSelect: () => void onRemind() },
          { label: t('setLock'), disabled: p.locked, onSelect: () => setLockOpen(true) },
        ]}
      />
      {lockOpen && <LockTimeDialog periodId={p.periodId} periodName={p.periodName} lockAt={p.lockAt} custom={p.custom} onClose={() => setLockOpen(false)} />}
    </>
  );
}
