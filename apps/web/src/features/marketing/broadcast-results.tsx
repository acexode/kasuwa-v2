'use client';

import { useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import { StatusChip, type ChipTone } from '@/features/quotes/design';
import { useMk } from './hooks';

export type BroadcastRow = { id: string; name: string; channel: 'whatsapp' | 'sms'; status: string; recipients: number; sent: number; skipped: number; failed: number; scheduledAt: string | null };
type Stats = { recipients: number; queued: number; sent: number; failed: number; skipped: number; optedOut: number };

const STATUS_TONE: Record<string, ChipTone> = { draft: 'stone', scheduled: 'sky', sending: 'iris', sent: 'moss', cancelled: 'rose' };
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

function Bar({ value, total, tone }: { value: number; total: number; tone: 'slate' | 'crit' | 'jade' }) {
  const w = total > 0 ? Math.max(value > 0 ? 1.5 : 0, (value / total) * 100) : 0;
  const bg = tone === 'crit' ? 'bg-chart-crit' : tone === 'jade' ? 'bg-jade' : 'bg-slate-strong';
  return <span aria-hidden className="block h-2 w-full rounded-[1px] bg-divider"><span className={`block h-full rounded-[1px] ${bg}`} style={{ width: `${w}%` }} /></span>;
}

/** Funnel and delivery breakdown for one broadcast. Only the stages the delivery log records are shown. */
export function BroadcastResults({ b }: { b: BroadcastRow }) {
  const t = useTranslations('marketing');
  const stats = useMk<Stats>(`/marketing/broadcasts/${b.id}/stats`);
  if (stats.isLoading || !stats.data) return <Skeleton className="h-40" />;
  const s = stats.data;
  const stages: { key: string; n: number; tone: 'slate' | 'crit' | 'jade'; of?: string }[] = [
    { key: 'recipients', n: s.recipients, tone: 'slate' },
    { key: 'sent', n: s.sent, tone: 'slate', of: t('broadcasts.results.ofRecipients', { pct: pct(s.sent, s.recipients) }) },
    { key: 'skipped', n: s.skipped, tone: 'slate', of: t('broadcasts.results.ofRecipients', { pct: pct(s.skipped, s.recipients) }) },
    { key: 'failed', n: s.failed, tone: 'crit', of: t('broadcasts.results.ofRecipients', { pct: pct(s.failed, s.recipients) }) },
    { key: 'optedOut', n: s.optedOut, tone: 'crit', of: t('broadcasts.results.ofRecipients', { pct: pct(s.optedOut, s.recipients) }) },
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-6 border-t border-divider px-6 py-5 max-lg:grid-cols-1 max-sm:px-4">
      <section aria-label={t('broadcasts.results.funnel')}>
        <div className="flex items-baseline justify-between pb-1"><span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('broadcasts.results.funnel').toUpperCase()}</span><span className="text-[12px] text-slate">{t('broadcasts.results.scaled')}</span></div>
        {stages.map((st) => (
          <div key={st.key} className="grid h-[47px] grid-cols-[180px_minmax(0,1fr)_64px_130px] items-center gap-4 border-b border-divider max-sm:grid-cols-[110px_minmax(0,1fr)_56px]">
            <span className={`text-[15px] font-medium ${st.tone === 'crit' && st.n > 0 ? 'text-status-critical-text' : ''}`}>{t(`broadcasts.results.stage.${st.key}`)}</span>
            <Bar value={st.n} total={s.recipients} tone={st.tone} />
            <span className="text-right text-[15px] font-semibold tabular-nums">{st.n.toLocaleString()}</span>
            <span className="text-[13px] text-slate tabular-nums max-sm:hidden">{st.of}</span>
          </div>
        ))}
      </section>
      <div className="flex flex-col gap-4">
        <section className="rounded-[14px] px-[18px] py-4 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="pb-2 text-[11px] font-semibold tracking-[0.08em] text-slate">{t('broadcasts.results.notDelivered', { count: s.skipped + s.failed }).toUpperCase()}</div>
          <div className="flex justify-between py-1.5 text-[14px]"><span>{t('broadcasts.results.skippedLine')}</span><span className="font-semibold tabular-nums">{s.skipped}</span></div>
          <div className="flex justify-between py-1.5 text-[14px]"><span>{t('broadcasts.results.failedLine')}</span><span className="font-semibold tabular-nums">{s.failed}</span></div>
        </section>
        <section className="rounded-[14px] px-[18px] py-4 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="pb-2 text-[11px] font-semibold tracking-[0.08em] text-slate">{t('broadcasts.results.optOuts', { count: s.optedOut }).toUpperCase()}</div>
          <p className="m-0 text-[14px] leading-normal text-slate-strong">{t('broadcasts.results.optOutBody')}</p>
        </section>
      </div>
    </div>
  );
}

/** One broadcast in the list: name, channel, status and progress, with the results opened inline. */
export function BroadcastHead({ b, label, channelLabel, progress }: { b: BroadcastRow; label: string; channelLabel: string; progress: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2"><strong className="text-[16px] font-semibold">{b.name}</strong><StatusChip tone={STATUS_TONE[b.status] ?? 'stone'}>{label}</StatusChip></span>
      <span className="text-[13px] text-slate">{channelLabel} · {progress}</span>
    </div>
  );
}
