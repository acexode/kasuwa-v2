'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CallIcon, ChevronRightIcon, ConversationsIcon, EmailIcon, RoutingIcon, Skeleton, SmsIcon, UssdIcon, WebchatIcon, type IconComponent } from '@kasuwa/ui';
import { useList } from '@/features/email/hooks';

export type ChannelStatus = 'active' | 'pending' | 'disabled' | 'failed';
export type ChannelOverview = {
  channel: string; status: ChannelStatus | 'not_configured'; href: string;
  items: { id: string; name: string; detail: string | null; status: ChannelStatus }[];
};

export const statusColor = (s: ChannelOverview['status'] | ChannelStatus): 'green' | 'amber' | 'red' | 'gray' =>
  s === 'active' ? 'green' : s === 'pending' ? 'amber' : s === 'failed' ? 'red' : 'gray';

const CHANNEL_ICON: Record<string, IconComponent> = {
  email: EmailIcon, whatsapp: ConversationsIcon, sms: SmsIcon, webchat: WebchatIcon, voice: CallIcon, telephony: CallIcon, ussd: UssdIcon, routing: RoutingIcon,
};

const chip = (s: ChannelOverview['status'] | ChannelStatus) =>
  s === 'active' ? 'bg-status-available-tint text-status-available-text' : s === 'pending' || s === 'failed' ? 'bg-champagne-tint text-champagne-text' : 'bg-seg-track text-slate-strong';
const dot = (s: ChannelOverview['status'] | ChannelStatus) => (s === 'active' ? 'bg-jade-glow' : s === 'pending' || s === 'failed' ? 'bg-champagne' : 'bg-slate');

/** Every channel in one table: status, what is configured, and a link to the settings that manage it. */
export function ChannelsOverviewPanel() {
  const t = useTranslations('wsettings.communication.overview');
  const { tenant } = useParams<{ tenant: string }>();
  const q = useList<ChannelOverview>('/channels/overview');
  if (q.isLoading) return <Skeleton className="mt-3 h-24 w-full" />;
  const rows = q.data ?? [];
  const connected = rows.filter((c) => c.status === 'active').length;
  const attention = rows.filter((c) => c.status === 'pending' || c.status === 'failed').length;
  const notSet = rows.filter((c) => c.status === 'not_configured' || c.status === 'disabled').length;
  const cols = 'grid-cols-[minmax(0,1.1fr)_150px_minmax(0,2.4fr)_24px] max-md:grid-cols-[minmax(0,1fr)_130px_24px]';
  return (
    <div className="flex flex-col gap-3 pt-3">
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span><b className="font-semibold">{connected}</b> <span className="text-slate-strong">{t('connected')}</span></span>
        <span><b className="font-semibold">{attention}</b> <span className="text-champagne-text">{t('needsAttention')}</span></span>
        <span><b className="font-semibold">{notSet}</b> <span className="text-slate-strong">{t('notSetUp')}</span></span>
      </div>
      <div role="table" aria-label={t('title')} className="border-y border-ring">
        <div role="row" className={`grid ${cols} gap-3 border-b border-ring bg-field px-4 py-2.5 text-xs font-medium tracking-[0.06em] text-slate`}>
          <span>{t('col.channel')}</span><span>{t('col.status')}</span><span className="max-md:hidden">{t('col.identity')}</span><span />
        </div>
        {rows.map((c) => {
          const I = CHANNEL_ICON[c.channel.toLowerCase()] ?? EmailIcon;
          return (
            <Link key={c.channel} role="row" data-testid={`channel-${c.channel}`} href={`/${tenant}/${c.href}`} className={`grid ${cols} items-center gap-3 border-b border-divider px-4 py-3.5 text-[13.5px] text-fg no-underline last:border-b-0 hover:bg-seg-track`}>
              <span className="flex items-center gap-2.5 font-semibold"><I size={15} className="text-slate-strong" />{t(`names.${c.channel}`)}</span>
              <span><span className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-[12.5px] font-semibold ${chip(c.status)}`}><span aria-hidden className={`size-1.5 rounded-full ${dot(c.status)}`} />{t(`status.${c.status}`)}</span></span>
              <span className="text-slate-strong max-md:hidden">
                {c.items.length ? c.items.map((i) => [i.name, i.detail].filter(Boolean).join(' · ')).join(' · ') : <span className="text-slate">{t('nothing')}</span>}
              </span>
              <ChevronRightIcon size={14} className="text-slate" aria-label={c.items.length ? t('manage') : t('setUp')} />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
