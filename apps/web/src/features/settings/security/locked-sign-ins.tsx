'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, LockIcon, Skeleton } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { monoCls } from '@/features/relay/relay-ui';
import { SettingsBlock } from '../chrome';
import { YouInput } from '../you-ui';
import { RowBox } from '../ws-ui';
import { useLockedSignIns, useUnlockSignIn } from './use-security-admin';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Locked sign-ins after too many wrong passwords, with an unlock button per person and a box for an address not in the list. */
export function LockedSignInsBlock({ canUnlock }: { canUnlock: boolean }) {
  const t = useTranslations('w24a.locked');
  const q = useLockedSignIns();
  const unlock = useUnlockSignIn();
  const [email, setEmail] = useState('');
  const run = (address: string, onDone?: () => void) => unlock.mutate(address, { onSuccess: () => { notify.success(t('unlocked', { email: address })); onDone?.(); } });
  const mins = (iso: string) => Math.max(1, Math.round((Date.parse(iso) - Date.now()) / 60_000));
  const list = q.data ?? [];
  return (
    <SettingsBlock title={t('title')} description={t('help')}>
      {q.isPending ? <Skeleton className="h-16 w-full" /> : list.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{t('none')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((l) => (
            <RowBox key={l.email}>
              <span className="flex size-8 flex-none items-center justify-center rounded-full bg-champagne-tint text-champagne-text"><LockIcon size={14} aria-hidden /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="break-words text-[14px] font-semibold">{l.name ?? l.email}</span>
                {l.name ? <span className="break-all text-[12px] text-slate">{l.email}</span> : null}
                <span className="text-[12px] text-slate">{t('attempts', { count: l.failedAttempts })}{l.lastIp ? <> · <span className={monoCls}>{l.lastIp}</span></> : null}</span>
                <span className="text-[12px] font-medium text-champagne-text">{t('opensIn', { count: mins(l.lockedUntil) })}</span>
              </span>
              <Button size="sm" aria-label={t('unlockFor', { who: l.name ?? l.email })} disabled={!canUnlock} loading={unlock.isPending && unlock.variables === l.email} onClick={() => run(l.email)}>{t('unlock')}</Button>
            </RowBox>
          ))}
        </div>
      )}
      {canUnlock ? (
        <div className="flex items-center gap-2">
          <YouInput type="email" aria-label={t('byEmail')} placeholder={t('byEmail')} value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && EMAIL.test(email.trim())) run(email.trim(), () => setEmail('')); }} />
          <Button disabled={!EMAIL.test(email.trim())} onClick={() => run(email.trim(), () => setEmail(''))}>{t('unlockByEmail')}</Button>
        </div>
      ) : <p className="m-0 text-[12px] text-slate">{t('needSecurity')}</p>}
    </SettingsBlock>
  );
}
