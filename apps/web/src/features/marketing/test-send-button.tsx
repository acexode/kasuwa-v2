'use client';

import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, cn } from '@kasuwa/ui';
import { api, ApiError, getTenant } from '@/lib/api';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { notify } from '@/shell/notify';
import { relBtn } from '@/features/relay/relay-ui';

export type TestSendPayload = {
  channel: 'whatsapp' | 'sms';
  text?: string;
  template?: { name: string; language: string; params: string[] };
  /** Contact whose details fill the merge fields. */
  personId?: string;
  extra?: Record<string, unknown>;
};

/**
 * "Send a test to my WhatsApp": sends the message, with a sample contact's details in the merge fields, to the signed-in member's own profile phone.
 * Tests never count in results, the frequency cap or the budget. Without a phone number it asks for one instead of failing.
 */
export function TestSendButton({ payload, disabled, className }: { payload: TestSendPayload | null; disabled?: boolean; className?: string }) {
  const t = useTranslations('mktD.testSend');
  const profile = useMyProfile();
  const [needPhone, setNeedPhone] = useState(false);
  const channel = payload?.channel ?? 'whatsapp';
  const send = useMutation({
    mutationFn: async () => api.post<{ data: { to: string } }>('/marketing/test-send', payload),
    onSuccess: (r) => { setNeedPhone(false); notify.success(t('sent', { to: r.data.to })); },
    onError: (e) => {
      if (e instanceof ApiError && e.errors.some((x) => x.message === 'no_phone')) setNeedPhone(true);
      else notify.error(e);
    },
  });
  const click = () => {
    // The profile tells us before we ask the server.
    if (profile.data && !profile.data.phone) { setNeedPhone(true); return; }
    setNeedPhone(false);
    send.mutate();
  };
  return (
    <div className="flex flex-col gap-2">
      <button type="button" className={cn(relBtn, 'h-10 w-full justify-center', className)} disabled={!payload || disabled || send.isPending} onClick={click}>{t(channel === 'sms' ? 'buttonSms' : 'buttonWhatsapp')}</button>
      {needPhone && (
        <Banner tone="warning" action={<Link className="text-sm font-semibold underline" href={`/${getTenant()}/settings/profile#phone`}>{t('addPhoneLink')}</Link>}>
          {t('addPhone')}
        </Banner>
      )}
    </div>
  );
}
