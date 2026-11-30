'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { focusComposer, type ComposerMode } from './composer';
import { draftNextAction, useDismissNextAction, useNextAction, type NextAction } from './contact360-api';
import { windowClock } from './contact-feed';

/** Pure: how long ago an instant was, as "3h 40m" or "12m", for the reason line. */
export function agoLabel(iso: string, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.max(m, 1)}m`;
}

/** Pure: composer modes to try for a suggestion, best first. The composer takes the first one the contact can actually be reached on. */
export function modesFor(action: Pick<NextAction, 'channel'>): ComposerMode[] {
  const first: ComposerMode[] = action.channel === 'SMS' ? ['sms'] : action.channel === 'WHATSAPP' ? ['whatsapp'] : [];
  return [...first, 'whatsapp', 'sms', 'email', 'note'];
}

/**
 * The one thing worth doing next for this contact. The rule is decided by the server from real data (a promise on a call, a customer
 * waiting while the WhatsApp window is open, an overdue invoice); every number and quote below comes from that data. When an AI
 * provider is set up it only phrases the draft. "Not now" is remembered for you and this contact.
 */
export function NextActionCard({ personId, name }: { personId: string; name: string }) {
  const t = useTranslations('contact360.nba');
  const locale = useLocale();
  const fmt = useFormat();
  const q = useNextAction(personId);
  const dismiss = useDismissNextAction(personId);
  const [drafting, setDrafting] = useState(false);
  const s = q.data?.suggestion;
  if (!s) return null;
  const p = s.params;
  const first = name.split(' ')[0] ?? name;
  const money = typeof p.amountMinor === 'string' && typeof p.currency === 'string' ? fmt.money({ amountMinor: p.amountMinor, currencyCode: p.currency }) : '';
  const date = typeof p.dueDate === 'string' ? new Date(`${p.dueDate}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';
  const left = typeof p.minutesLeft === 'number' ? windowClock(p.minutesLeft) : '';
  const ago = typeof p.at === 'string' ? agoLabel(p.at) : '';
  const vars = { name: first, quote: String(p.quote ?? ''), number: String(p.number ?? ''), amount: money, date, left, ago, channel: s.channel === 'SMS' ? 'SMS' : 'WhatsApp' };
  const title = t(`${s.rule}.title`, vars);
  const reason = t(s.rule === 'reply_owed' && s.channel === 'SMS' ? 'reply_owed.reasonSms' : `${s.rule}.reason`, vars);

  const draft = async () => {
    setDrafting(true);
    try {
      // The model may only phrase the facts of the rule; without a provider, or on a failure, the page's own wording is used.
      const ai = q.data?.ai ? await draftNextAction(personId, s.key).catch(() => null) : null;
      focusComposer(modesFor(s), ai ?? t(`${s.rule}.draft`, vars));
    } catch (e) {
      notify.error(e);
    } finally {
      setDrafting(false);
    }
  };

  return (
    <section aria-label={t('title')} className="flex flex-col gap-2 rounded-[10px] bg-jade-tint p-3" data-testid="next-best-action">
      <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-jade-text">{t('title')}</span>
      <span className="text-[14px] font-semibold">{title}</span>
      <span className="text-[13px] leading-[1.5] text-slate-strong">{reason}</span>
      <div className="flex gap-2">
        <button type="button" disabled={drafting} onClick={() => void draft()} className="inline-flex h-8 items-center justify-center rounded-[10px] border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60">{t('draft')}</button>
        <button type="button" disabled={dismiss.isPending} onClick={() => dismiss.mutate(s.key)} className="inline-flex h-8 items-center justify-center rounded-[10px] px-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-seg-track hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">{t('notNow')}</button>
      </div>
    </section>
  );
}
