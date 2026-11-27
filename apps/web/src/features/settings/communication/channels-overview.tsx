'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card, Skeleton, Tag } from '@kasuwa/ui';
import { useList } from '@/features/email/hooks';

export type ChannelStatus = 'active' | 'pending' | 'disabled' | 'failed';
export type ChannelOverview = {
  channel: string; status: ChannelStatus | 'not_configured'; href: string;
  items: { id: string; name: string; detail: string | null; status: ChannelStatus }[];
};

export const statusColor = (s: ChannelOverview['status'] | ChannelStatus): 'green' | 'amber' | 'red' | 'gray' =>
  s === 'active' ? 'green' : s === 'pending' ? 'amber' : s === 'failed' ? 'red' : 'gray';

/** Every channel in one list: status, what is configured, and a link to the settings that manage it. */
export function ChannelsOverviewPanel() {
  const t = useTranslations('wsettings.communication.overview');
  const { tenant } = useParams<{ tenant: string }>();
  const q = useList<ChannelOverview>('/channels/overview');
  if (q.isLoading) return <Skeleton className="mt-3 h-24 w-full" />;
  return (
    <div className="flex flex-col gap-3 pt-3">
      <p className="text-sm text-fg-muted">{t('help')}</p>
      {(q.data ?? []).map((c) => (
        <Card key={c.channel} className="flex flex-col gap-2" data-testid={`channel-${c.channel}`}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{t(`names.${c.channel}`)}</h3>
            <Tag color={statusColor(c.status)}>{t(`status.${c.status}`)}</Tag>
            <Link className="ml-auto text-sm text-accent underline" href={`/${tenant}/${c.href}`}>{c.items.length ? t('manage') : t('setUp')}</Link>
          </div>
          {c.items.length ? (
            <ul className="divide-y divide-border">
              {c.items.map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className="font-medium">{i.name}</span>
                  {i.detail ? <span className="text-fg-muted">{i.detail}</span> : null}
                  <Tag color={statusColor(i.status)}>{t(`status.${i.status}`)}</Tag>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-fg-muted">{t('nothing')}</p>}
        </Card>
      ))}
    </div>
  );
}
