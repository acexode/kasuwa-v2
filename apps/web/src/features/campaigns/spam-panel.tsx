'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import type { SpamReport } from '@kasuwa/shared';
import { Banner, Button, ProgressBar, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';

export type SpamInput = { subject: string; preheader: string; design: unknown; bodyHtml: string; plainText: string };

/** Content check with a score and, for every finding, what to change. Runs when opened; re-run after edits. */
export function SpamPanel({ input, autorun = true }: { input: SpamInput; autorun?: boolean }) {
  const t = useTranslations('emailComposer.spam');
  const check = useMutation({
    mutationFn: async () => (await api.post<{ data: SpamReport }>('/email-design/spam-check', { subject: input.subject, preheader: input.preheader || undefined, plainText: input.plainText || undefined, ...(input.design ? { design: input.design } : { bodyHtml: input.bodyHtml }) })).data,
    onError: (e) => notify.error(e),
  });
  const run = check.mutate;
  // Once on open; the button re-runs it.
  useEffect(() => { if (autorun) run(); }, []);
  const r = check.data;
  
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Button size="sm" loading={check.isPending} onClick={() => run()}>{t('run')}</Button>
        {r ? <Tag color={r.rating === 'bad' ? 'red' : r.rating === 'warn' ? 'amber' : 'green'}>{t(`rating.${r.rating}`)}</Tag> : null}
        {r ? <span className="text-sm text-fg-muted">{t('score', { score: r.score })}</span> : null}
      </div>
      {r ? (
        <>
          <ProgressBar value={Math.min(100, r.score)} label={t('scoreLabel')} />
          {r.checks.length === 0 ? <Banner tone="success">{t('clean')}</Banner> : (
            <ul className="flex flex-col gap-2">
              {r.checks.map((c) => (
                <li key={c.id} className="rounded-control p-2 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                  <p className="flex items-center gap-2 text-sm"><Tag color={c.severity === 'fail' ? 'red' : c.severity === 'warn' ? 'amber' : 'gray'}>{t(`severity.${c.severity}`)}</Tag>{c.message}</p>
                  <p className="mt-1 text-sm text-fg-muted">{t('fix')}: {c.fix}</p>
                </li>
              ))}
            </ul>
          )}
          <Banner tone="info">{r.disclaimer}</Banner>
        </>
      ) : null}
    </div>
  );
}
