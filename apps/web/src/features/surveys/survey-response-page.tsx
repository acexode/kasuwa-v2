'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Card, Skeleton, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';

type View = { question: string; kind: 'csat' | 'nps'; min: number; max: number; thankYou: string; ticketNumber: number | null; state: 'open' | 'responded' | 'expired' };

/** Public survey page behind the emailed link. A visit only shows the form; the answer is saved when the person confirms. */
export function SurveyResponsePage({ token }: { token: string }) {
  const t = useTranslations('surveys.public');
  const preset = Number(useSearchParams().get('score'));
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const path = `/public/surveys/${encodeURIComponent(token)}`;

  useEffect(() => {
    api.get<{ data: View }>(path).then((r) => {
      setView(r.data);
      if (Number.isInteger(preset) && preset >= r.data.min && preset <= r.data.max) setScore(preset);
    }).catch(() => setError(true));
  }, [path, preset]);

  const submit = async () => {
    if (score === null) return;
    try {
      setDone((await api.post<{ data: { thankYou: string } }>(path, { score, comment: comment || undefined })).data.thankYou);
    } catch {
      setError(true);
    }
  };

  if (error) return <main className="p-10 text-center">{t('invalid')}</main>;
  if (!view) return <main className="mx-auto max-w-md p-6"><Skeleton className="h-32" /></main>;
  if (done) return <main className="mx-auto max-w-md p-10 text-center"><p>{done}</p></main>;
  if (view.state !== 'open') return <main className="p-10 text-center">{view.state === 'responded' ? t('already') : t('expired')}</main>;
  const scores = Array.from({ length: view.max - view.min + 1 }, (_, i) => view.min + i);
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <Card className="flex flex-col gap-4">
        <h1 className="text-lg font-semibold">{view.question}</h1>
        <div role="radiogroup" aria-label={view.question} className="flex flex-wrap gap-1">
          {scores.map((n) => (
            <Button key={n} role="radio" aria-checked={score === n} variant={score === n ? 'primary' : 'secondary'} onClick={() => setScore(n)}>{n}</Button>
          ))}
        </div>
        <p className="text-xs text-fg-muted">{view.kind === 'nps' ? t('npsScale') : t('csatScale')}</p>
        <Textarea aria-label={t('comment')} placeholder={t('comment')} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
        <div><Button variant="primary" disabled={score === null} onClick={() => void submit()}>{t('submit')}</Button></div>
      </Card>
    </main>
  );
}
