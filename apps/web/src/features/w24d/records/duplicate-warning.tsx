'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Banner } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { linkBtn } from '@/features/relay/detail-ui';
import { useDuplicateCheck } from './use-duplicate-check';

const FIELD_KEYS = ['name', 'emails', 'phones', 'domain', 'website'];
/** "emails.primaryEmail" -> the first path part, mapped to a plain word when we have one. */
const matchedWord = (path: string, t: (k: string) => string) => { const head = path.split('.')[0]!; return FIELD_KEYS.includes(head) ? t(`on.${head}`) : head; };

/**
 * Warns before a duplicate is created: the strongest matches with a link to each. It never blocks saving, and stays quiet
 * when the check fails or finds nothing. `compact` is the one-line form for the inline new row.
 */
export function DuplicateWarning({ object, record, compact = false }: { object: string; record: Record<string, unknown>; compact?: boolean }) {
  const t = useTranslations('w24d.duplicates');
  const check = useDuplicateCheck(object, record);
  if (!check.data?.hasDuplicates) return null;
  const tenant = getTenant() ?? '';
  const [first, ...more] = check.data.matches;
  if (!first) return null;
  const href = (id: string) => `/${tenant}/objects/${object}/${id}`;
  const pct = (s: number) => Math.round(s * 100);

  if (compact) {
    return (
      <div role="status" className="flex items-center gap-2 border-b border-border bg-surface px-3 py-1.5 text-[13px] text-champagne-text" data-testid="duplicate-warning">
        <span>{t('compact', { pct: pct(first.score) })}</span>
        <Link href={href(first.id)} className={linkBtn}>{first.label}</Link>
        {more.length ? <span className="text-slate">{t('more', { n: more.length })}</span> : null}
      </div>
    );
  }
  return (
    <Banner tone="warning" title={check.data.matches.length > 1 ? t('titleMany') : t('title')}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="duplicate-warning">
        {check.data.matches.slice(0, 3).map((m) => (
          <li key={m.id} className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
            <Link href={href(m.id)} target="_blank" className={linkBtn}>{m.label}</Link>
            <span className="text-slate">{t('matched', { pct: pct(m.score), on: m.matchedOn.map((p) => matchedWord(p, t as unknown as (k: string) => string)).filter((v, i, a) => a.indexOf(v) === i).join(', ') })}</span>
          </li>
        ))}
      </ul>
      <p className="m-0 mt-1 text-[13px] text-slate">{t('hint')}</p>
    </Banner>
  );
}
