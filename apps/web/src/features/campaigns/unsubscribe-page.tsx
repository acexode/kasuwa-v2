'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Skeleton, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';

type Prefs = { email: string; suppressed: boolean; topics: { id: string; name: string; description: string | null; subscribed: boolean }[] };

/** Public preference page behind the unsubscribe link. The signed token is the only credential. */
export function UnsubscribePage({ token }: { token: string }) {
  const t = useTranslations('campaigns.unsubscribe');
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
  if (error) return <main className="p-10 text-center">{t('invalid')}</main>;
  if (!prefs) return <main className="mx-auto max-w-md p-6"><Skeleton className="h-32" /></main>;
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-base text-fg-muted">{t('for', { email: prefs.email })}</p>
      <Card className="flex flex-col gap-3">
        {prefs.topics.map((x) => (
          <Switch key={x.id} checked={x.subscribed} onCheckedChange={(v) => void change(v ? 'resubscribe' : 'unsubscribe', x.id)} label={x.name} />
        ))}
        {prefs.suppressed ? (
          <Button onClick={() => void change('resubscribe', null)}>{t('resubscribeAll')}</Button>
        ) : (
          <Button variant="danger" onClick={() => void change('unsubscribe', null)}>{t('unsubscribeAll')}</Button>
        )}
      </Card>
    </main>
  );
}
