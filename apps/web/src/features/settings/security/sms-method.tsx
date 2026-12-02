'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, SmsIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { Pill, relRowBtn } from '@/features/relay/relay-ui';
import { notify } from '@/shell/notify';
import { Labelled, YouInput } from '../you-ui';
import { useAction } from './use-s1';

export type SmsStatus = { smsPhone: string | null; smsEnabled?: boolean; smsVerified?: boolean };

const PHONE = /^\+[1-9]\d{7,14}$/;

/** Text-message sign-in: save a number, prove it with a code, then it works as a second step at sign-in. */
export function SmsMethod({ status }: { status: SmsStatus | undefined }) {
  const t = useTranslations('you.security');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'idle' | 'code' | 'off'>('idle');
  const on = !!status?.smsEnabled;
  const reset = () => { setStep('idle'); setCode(''); setPhone(''); };
  const send = useAction(async () => {
    if (phone) await api.put('/me/security/sms/phone', { phone });
    await api.post('/me/security/sms/send');
  }, () => { setStep('code'); notify.success(t('smsSent')); });
  const resend = useAction(() => api.post('/me/security/sms/send'), () => notify.success(t('smsSent')));
  const enable = useAction(() => api.post('/me/security/sms/enable', { code }), () => { reset(); notify.success(t('smsOnToast')); });
  const disable = useAction(() => api.post('/me/security/sms/disable', { code }), () => { reset(); notify.success(t('smsOffToast')); });
  const masked = status?.smsPhone ? `${status.smsPhone.slice(0, 7)} ••• ${status.smsPhone.slice(-4)}` : null;
  const phoneBad = phone.length > 0 && !PHONE.test(phone);
  return (
    <div className="flex flex-col gap-3 rounded-nav p-4 text-left shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
      <span className="flex items-center gap-2 text-[14px] font-semibold">
        <SmsIcon size={16} /><span className="min-w-0 flex-1">{t('sms')}</span>
        {on && <Pill tone="jade">{t('on')}</Pill>}
      </span>
      <span className="text-[13px] leading-normal text-slate">
        {masked ? t('smsTo', { phone: masked }) : t('smsNone')} {t('smsRisk')}
      </span>
      {step === 'idle' && !on && (
        <div className="flex flex-col gap-2">
          <Labelled label={t('smsPhoneLabel')} hint={t('smsPhoneHint')} error={phoneBad ? t('smsPhoneBad') : undefined}>
            {(id) => <YouInput id={id} type="tel" autoComplete="tel" placeholder="+2348012345678" value={phone} onChange={(e) => setPhone(e.target.value.trim())} aria-invalid={phoneBad} />}
          </Labelled>
          <div>
            <Button variant="primary" loading={send.isPending} disabled={phone ? phoneBad : !status?.smsPhone} onClick={() => send.mutate()}>{t('smsSend')}</Button>
          </div>
        </div>
      )}
      {step === 'code' && !on && (
        <div className="flex flex-col gap-2">
          <Labelled label={t('smsCodeLabel')}>{(id) => <YouInput id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}</Labelled>
          <div className="flex gap-2">
            <Button variant="primary" loading={enable.isPending} disabled={code.length !== 6} onClick={() => enable.mutate()}>{t('smsTurnOn')}</Button>
            <button type="button" className={relRowBtn} disabled={resend.isPending} onClick={() => resend.mutate()}>{t('smsResend')}</button>
          </div>
        </div>
      )}
      {on && step === 'idle' && (
        <div><button type="button" className={relRowBtn} onClick={() => { resend.mutate(); setStep('off'); }}>{t('smsTurnOff')}</button></div>
      )}
      {on && step === 'off' && (
        <div className="flex flex-col gap-2">
          <Labelled label={t('smsOffLabel')} hint={t('smsOffHint')}>{(id) => <YouInput id={id} inputMode="numeric" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.trim())} />}</Labelled>
          <div className="flex gap-2">
            <Button variant="danger" loading={disable.isPending} disabled={!code} onClick={() => disable.mutate()}>{t('smsTurnOff')}</Button>
            <button type="button" className={relRowBtn} onClick={reset}>{t('smsCancel')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
