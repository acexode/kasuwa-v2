'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { Banner, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { PublicFrame, PublicHeader, publicPrimary } from '@/features/public/public-frame';

type View = { business: string; channel: 'EMAIL' | 'SMS' | 'WHATSAPP'; purpose: string; status: 'pending' | 'confirmed' | 'expired' | 'failed' };

/** Public page behind the link in an opt-in request. Nothing is recorded until the person presses the button. */
export function OptinConfirmPage({ token }: { token: string }) {
  const t = useTranslations('w23d.optinPublic');
  const [view, setView] = useState<View | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = `/public/optin/${encodeURIComponent(token)}`;
  useEffect(() => {
    api.get<{ data: View }>(path).then((r) => { setView(r.data); setDone(r.data.status === 'confirmed'); }).catch(() => setInvalid(true));
  }, [path]);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`${path}/confirm`);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };
  const frame = (body: ReactNode) => (
    <PublicFrame poweredBy={t('poweredBy')}>
      <PublicHeader name={view?.business || t('brand')} />
      <div className="flex flex-1 flex-col gap-3 px-4 py-5">{body}</div>
    </PublicFrame>
  );
  if (invalid) return frame(<p className="py-10 text-center text-[15px] text-slate-strong">{t('invalid')}</p>);
  if (!view) return frame(<Skeleton className="h-32" />);
  if (done) return frame(<><h1 className="text-2xl font-semibold leading-[1.2] tracking-[-0.02em]">{t('thanks')}</h1><p className="text-[15px] text-slate-strong">{t('thanksBody', { business: view.business })}</p></>);
  if (view.status !== 'pending') return frame(<p className="py-10 text-center text-[15px] text-slate-strong">{t('expired')}</p>);
  return frame(
    <>
      <h1 className="text-2xl font-semibold leading-[1.2] tracking-[-0.02em]">{t('title', { business: view.business })}</h1>
      <p className="text-[15px] leading-normal text-slate-strong">{t(`body.${view.channel}`, { business: view.business })}</p>
      {error && <Banner tone="danger">{error}</Banner>}
      <button type="button" className={publicPrimary} disabled={busy} onClick={() => void confirm()}>{t('confirm')}</button>
      <p className="text-[12px] text-slate">{t('note')}</p>
    </>,
  );
}
