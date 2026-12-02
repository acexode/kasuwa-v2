'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { legalOf, PublicFrame, PublicHeader } from '@/features/public/public-frame';

type Prefs = { workspace?: { name: string; logoUrl: string | null; privacyPolicyUrl?: string | null; termsUrl?: string | null } | null; email: string; suppressed: boolean; topics: { id: string; name: string; description: string | null; subscribed: boolean }[] };

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-[26px] w-11 flex-none rounded-full ${on ? 'bg-[var(--t-brand)]' : 'bg-[var(--k-divider)] shadow-[inset_0_0_0_1px_var(--k-ring-control)]'}`}>
      <span className={`absolute top-[3px] size-5 rounded-full bg-surface shadow-[0_0_0_1px_rgba(11,15,23,0.08)] ${on ? 'end-[3px]' : 'start-[3px]'}`} />
    </button>
  );
}

/** Public preference page behind the unsubscribe link. The signed token is the only credential. */
export function UnsubscribePage({ token }: { token: string }) {
  const t = useTranslations('campaigns.unsubscribe');
  const tl = useTranslations('common.publicLegal');
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [error, setError] = useState(false);
  const path = `/public/unsubscribe/${encodeURIComponent(token)}`;
  const load = useCallback(async () => {
    try {
      setPrefs((await api.get<{ data: Prefs }>(path)).data);
    } catch {
      setError(true);
    }
  }, [path]);
  useEffect(() => void load(), [load]);
  const change = async (action: 'unsubscribe' | 'resubscribe', topicId: string | null) => {
    setPrefs((await api.post<{ data: Prefs }>(path, { action, topicId })).data);
  };
  const frame = (body: ReactNode) => (
    <PublicFrame poweredBy={t('poweredBy')} legal={legalOf(prefs?.workspace, { privacy: tl('privacy'), terms: tl('terms') })}>
      <PublicHeader name={prefs?.workspace?.name ?? t('brand')} logoUrl={prefs?.workspace?.logoUrl} />
      <div className="flex flex-1 flex-col gap-1.5 px-4 py-5">{body}</div>
    </PublicFrame>
  );
  if (error) return frame(<p className="py-10 text-center text-[15px] text-slate-strong">{t('invalid')}</p>);
  if (!prefs) return frame(<Skeleton className="h-32" />);
  return frame(
    <>
      <h1 className="text-2xl font-semibold leading-[1.2] tracking-[-0.02em]">{t('title')}</h1>
      <p className="text-[15px] leading-normal text-slate-strong">{t('for', { email: prefs.email })}</p>
      <ul className="mt-1.5 flex flex-col">
        {prefs.topics.map((x) => (
          <li key={x.id} className="flex gap-3 border-b border-[var(--k-divider)] py-3.5">
            <span className="flex flex-1 flex-col gap-[3px]">
              <span className="text-[15px] font-semibold">{x.name}</span>
              {x.description && <span className="text-[13px] leading-[1.45] text-slate-strong">{x.description}</span>}
            </span>
            <Toggle on={x.subscribed} label={x.name} onChange={(v) => void change(v ? 'resubscribe' : 'unsubscribe', x.id)} />
          </li>
        ))}
      </ul>
      {prefs.suppressed ? (
        <button type="button" className="mt-3 flex h-12 w-full items-center justify-center rounded-xl border border-[var(--k-ring-control)] bg-surface text-[15px] font-medium" onClick={() => void change('resubscribe', null)}>{t('resubscribeAll')}</button>
      ) : (
        <button type="button" className="mt-3 self-start text-sm text-slate-strong" onClick={() => void change('unsubscribe', null)}>{t('unsubscribeAll')}</button>
      )}
    </>,
  );
}
