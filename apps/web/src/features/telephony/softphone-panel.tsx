'use client';

import { useTranslations } from 'next-intl';

/** Side-panel page: the dialler console in an iframe (microphone permission is delegated to it). */
export default function SoftphonePanel({ url }: { url: string }) {
  const t = useTranslations('telephony.softphone');
  return <iframe title={t('title')} src={url} allow="microphone; autoplay" className="h-full min-h-[480px] w-full border-0" />;
}
