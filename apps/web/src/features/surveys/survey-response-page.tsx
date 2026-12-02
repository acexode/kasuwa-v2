'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { legalOf, PublicFrame, PublicHeader } from '@/features/public/public-frame';

type View = { workspace?: { name: string; logoUrl: string | null; privacyPolicyUrl?: string | null; termsUrl?: string | null } | null; question: string; kind: 'csat' | 'nps'; min: number; max: number; thankYou: string; ticketNumber: number | null; state: 'open' | 'responded' | 'expired' };

const primary = 'flex h-12 w-full items-center justify-center rounded-xl bg-[var(--t-brand)] text-[15.5px] font-semibold text-[var(--t-brand-ink)] disabled:opacity-50';

/** Public survey page behind the emailed link. A visit only shows the form; the answer is saved when the person confirms. */
export function SurveyResponsePage({ token }: { token: string }) {
  const t = useTranslations('surveys.public');
  const tl = useTranslations('common.publicLegal');
  const preset = Number(useSearchParams().get('score'));
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const path = `/public/surveys/${encodeURIComponent(token)}`;

  useEffect(() => {
    api.get<{ data: View }>(path).then((r) => {
      setView(r.data);
      if (Number.isInteger(preset) && preset >= r.data.min && preset <= r.data.max) { setScore(preset); setStep(2); }
    }).catch(() => setError(true));
  }, [path, preset]);

  const submit = async (withComment: boolean) => {
    if (score === null) return;
    try {
      setDone((await api.post<{ data: { thankYou: string } }>(path, { score, comment: withComment && comment ? comment : undefined })).data.thankYou);
    } catch {
      setError(true);
    }
  };

  const frame = (body: ReactNode, center = false) => (
    <PublicFrame poweredBy={t('poweredBy')} legal={legalOf(view?.workspace, { privacy: tl('privacy'), terms: tl('terms') })}>
      <PublicHeader name={view?.workspace?.name ?? t('brand')} logoUrl={view?.workspace?.logoUrl} />
      <div className={`flex flex-1 flex-col gap-[22px] px-4 py-5 ${center ? 'justify-center' : ''}`}>{body}</div>
    </PublicFrame>
  );
  const title = (h: string, sub?: string) => (
    <div className="flex flex-col gap-1.5">
      <h1 className="text-2xl font-semibold leading-[1.2] tracking-[-0.02em]">{h}</h1>
      {sub && <p className="text-[15px] leading-normal text-slate-strong">{sub}</p>}
    </div>
  );
  if (error) return frame(<p className="text-center text-[15px] text-slate-strong">{t('invalid')}</p>, true);
  if (!view) return frame(<Skeleton className="h-32" />);
  if (done) return frame(title(done), true);
  if (view.state !== 'open') return frame(title(view.state === 'responded' ? t('already') : t('expired')), true);
  const scores = Array.from({ length: view.max - view.min + 1 }, (_, i) => view.min + i);
  return frame(
    <>
      <div className="flex items-center gap-2.5">
        <span className="h-[3px] flex-1 rounded-sm bg-[var(--k-divider)]"><span className="block h-full rounded-sm bg-[var(--t-brand)]" style={{ width: step === 1 ? '50%' : '100%' }} /></span>
        <span className="text-xs text-slate">{t('stepOf', { step, total: 2 })}</span>
      </div>
      {step === 1 ? (
        <>
          {title(view.question)}
          <div className="flex flex-col gap-2">
            <div role="radiogroup" aria-label={view.question} className="flex overflow-hidden rounded-md shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
              {scores.map((n, i) => (
                <button key={n} type="button" role="radio" aria-checked={score === n} onClick={() => { setScore(n); setStep(2); }} className={`flex h-12 flex-1 items-center justify-center text-[15px] font-medium tabular-nums ${i > 0 ? 'border-s border-[var(--k-ring-control)]' : ''} ${score === n ? 'bg-[var(--t-brand)] text-[var(--t-brand-ink)]' : ''}`}>{n}</button>
              ))}
            </div>
            <p className="text-[12.5px] text-slate">{view.kind === 'nps' ? t('npsScale') : t('csatScale')}</p>
          </div>
        </>
      ) : (
        <>
          <span className="inline-flex items-center gap-1.5 self-start text-[13px] text-slate-strong">
            {t('youChose')}<span className="inline-flex h-6 items-center rounded bg-[var(--t-brand-tint)] px-2 font-bold text-[var(--t-brand-deep)]">{score}</span>
            <button type="button" className="font-semibold text-[var(--t-brand)]" onClick={() => setStep(1)}>{t('change')}</button>
          </span>
          {title(t('commentTitle'), t('commentHint'))}
          <textarea aria-label={t('comment')} placeholder={t('comment')} rows={4} value={comment} onChange={(e) => setComment(e.target.value)} className="min-h-[120px] resize-none rounded-[10px] bg-surface px-3.5 py-3 text-base leading-normal text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:shadow-[inset_0_0_0_2px_var(--t-brand)]" />
          <button type="button" className={primary} onClick={() => void submit(true)}>{t('send')}</button>
          <button type="button" className="self-center text-sm text-slate-strong" onClick={() => void submit(false)}>{t('skip')}</button>
        </>
      )}
    </>,
  );
}
