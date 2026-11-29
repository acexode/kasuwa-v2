'use client';

import { useTranslations } from 'next-intl';
import { Banner, Button, WarningIcon } from '@kasuwa/ui';
import { ApiError } from '@/lib/api';

/** What the person reads for a failed load: what happened and what to do, never the server's raw text (patterns 03). */
function useFriendly(error: unknown) {
  const t = useTranslations('common');
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 403) return { title: t('forbiddenTitle'), body: t('forbiddenBody'), retry: false };
  // A record the viewer cannot see reads as missing, so its existence is never confirmed.
  if (status === 404) return { title: t('notFoundTitle'), body: t('notFoundBody'), retry: false };
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return { title: t('loadError'), body: offline ? t('offlineBody') : t('loadErrorBody'), retry: true };
}

export type LoadErrorProps = {
  error: unknown;
  onRetry?: () => void;
  /** `inline` is a danger banner for widgets; `page` is the neutral tile card for a failed screen. */
  variant?: 'inline' | 'page';
  className?: string;
};

export function LoadError({ error, onRetry, variant = 'inline', className }: LoadErrorProps) {
  const t = useTranslations('common');
  const f = useFriendly(error);
  const retry = f.retry && onRetry ? <Button size="sm" onClick={onRetry}>{t('retry')}</Button> : undefined;
  if (variant === 'inline') {
    return <Banner tone="danger" title={f.title} action={retry} className={className}>{f.body}</Banner>;
  }
  return (
    <div role="alert" className={className ?? 'flex justify-center px-6 py-16'}>
      <div className="flex w-full max-w-[340px] flex-col items-start gap-3">
        <span className="flex size-12 items-center justify-center rounded-[12px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]"><WarningIcon size={22} aria-hidden /></span>
        <h2 className="text-md font-semibold text-ink">{f.title}</h2>
        <p className="text-base leading-normal text-slate-strong">{f.body}</p>
        {retry}
      </div>
    </div>
  );
}
