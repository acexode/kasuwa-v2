'use client';

import { useLocale, useTranslations } from 'next-intl';
import { RetryIcon, Skeleton, SparklesIcon, cn } from '@kasuwa/ui';
import { useAiStatus } from '@/features/ai/api';
import { getTenant } from '@/lib/api';
import { useAiSentiment, useAiSummary, type Sentiment } from './contact360-api';

/** Pure: the bullet text of the model as clean lines (list markers and blank lines removed). */
export function summaryLines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '').trim()).filter(Boolean);
}

/** The 12px semibold uppercase label of the design (the shared eyebrow is medium weight). */
const eyebrow = 'text-[12px] font-semibold tracking-[0.06em] text-slate uppercase';

const BAR: Record<Sentiment, string> = { positive: 'h-[22px] bg-chart-good', neutral: 'h-4 bg-chart-other', negative: 'h-2.5 bg-chart-3' };

/** The last interactions as bars, oldest first: green for a good mood, brick for a bad one, grey between. */
export function SentimentBars({ items, note }: { items: { at: string; kind: string; label: Sentiment }[]; note: string | null }) {
  const t = useTranslations('contact360.ai');
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-2">
      <span className={eyebrow}>{t('sentiment', { count: items.length })}</span>
      <div className="flex h-6 items-end gap-1" role="img" aria-label={t('sentimentChart', { count: items.length })} data-testid="sentiment-bars">
        {items.map((i, n) => (
          <span key={n} className={cn('flex-1 rounded-[2px]', BAR[i.label])} data-sentiment={i.label} title={t('bar', { kind: i.kind, date: new Date(i.at).toLocaleDateString(locale, { day: 'numeric', month: 'short' }), label: t(i.label) })} />
        ))}
      </div>
      {note && <span className="text-[13px] text-slate-strong">{note}</span>}
    </div>
  );
}

/**
 * The AI summary of a record and the mood of the customer in its last interactions. Both come from the workspace AI gateway on
 * demand. With no provider set up (or the credits used up) the card says so and links to the settings: it never shows a made-up summary.
 */
export function AiSummaryCard({ object, id }: { object: string; id: string }) {
  const t = useTranslations('contact360.ai');
  const locale = useLocale();
  const status = useAiStatus();
  const ready = status.data?.configured === true && !status.data.creditsExhausted;
  const summary = useAiSummary(object, id, ready);
  const sentiment = useAiSentiment(object, id, ready);
  if (status.isPending) return <Skeleton className="h-24 w-full" />;
  if (status.isError) return null;
  // The development mock provider echoes its prompt back: treat that like no provider rather than show it as a summary.
  const mock = /^\s*mock:/i.test(summary.data?.summary ?? '');
  const live = ready && !mock;
  const when = summary.dataUpdatedAt ? new Date(summary.dataUpdatedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '';
  const lines = summary.data ? summaryLines(summary.data.summary) : [];
  const refresh = () => { void summary.refetch(); void sentiment.refetch(); };
  return (
    <section aria-label={t('title')} className="flex flex-col gap-4" data-testid="ai-summary-card">
      <div className="flex items-center gap-2">
        <span className="text-slate-strong"><SparklesIcon size={16} strokeWidth={2} aria-hidden /></span>
        <h2 className="m-0 flex-1 text-[16px] font-semibold">{t('title')}</h2>
        {live && when && !summary.isFetching && <span className="text-[12px] text-slate" title={t('generatedAt', { time: when })}>{when}</span>}
        {live && (
          <button type="button" onClick={refresh} disabled={summary.isFetching} aria-label={t('refresh')} title={t('refresh')} className="grid size-6 place-items-center rounded-md text-slate hover:bg-seg-track hover:text-ink focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50">
            <RetryIcon size={14} strokeWidth={2} aria-hidden className={cn(summary.isFetching && 'animate-spin')} />
          </button>
        )}
      </div>

      {!live && (
        <div className="flex flex-col gap-1 rounded-[10px] bg-surface-sunken p-3 text-[13px] leading-[1.5]" data-testid="ai-disabled">
          <span className="font-semibold text-ink">{t('disabledTitle')}</span>
          <span className="text-slate-strong">{status.data?.creditsExhausted ? t('creditsOut') : t('disabledBody')}</span>
          {status.data?.isAdmin
            ? <a href={`/${getTenant() ?? ''}/settings/ai`} className="font-medium text-jade-link no-underline hover:underline">{t('setUp')}</a>
            : <span className="text-slate">{t('adminOnly')}</span>}
        </div>
      )}

      {live && summary.isPending && <div aria-busy className="flex flex-col gap-2"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-4/6" /></div>}
      {live && summary.isError && (
        <div className="flex flex-col gap-1 text-[13px]" role="alert"><span className="text-slate-strong">{t('failed')}</span><button type="button" onClick={refresh} className="w-fit font-medium text-jade-link hover:underline">{t('retry')}</button></div>
      )}
      {live && summary.data && (
        <div className="flex flex-col gap-1 text-[13px] leading-[1.5]">
          <span className={eyebrow}>{t('happened')}</span>
          {lines.length ? lines.map((l, i) => <span key={i}>{'·'} {l}</span>) : <span className="text-slate">{t('empty')}</span>}
        </div>
      )}
      {live && sentiment.data && (sentiment.data.items.length > 0
        ? <SentimentBars items={sentiment.data.items} note={sentiment.data.note} />
        : <p className="m-0 text-[13px] text-slate">{summary.data && lines.length === 0 ? t('sentimentNone') : t('sentimentUnavailable')}</p>)}
    </section>
  );
}
