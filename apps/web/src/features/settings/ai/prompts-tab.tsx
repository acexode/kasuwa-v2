'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Badge, Banner, Button, Card, Field, Select, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

export type PromptRow = { name: string; locale: string; resolvedLocale: string; version: number; body: string; isDefault: boolean; variables: string[] };
export type PromptVersion = { version: number; locale: string; body: string; builtin: boolean; createdAt: string | null };

const LOCALES = ['en', 'fr', 'pcm'] as const;
type Locale = (typeof LOCALES)[number];
const root = () => qk(getTenant(), 'ai-admin');

/** Tenant-level system and agent prompts. Every save is a new version; restoring republishes an older body. */
export function PromptsTab() {
  const t = useTranslations('aiSettings.prompts');
  const qc = useQueryClient();
  const prompts = useQuery({ queryKey: [...root(), 'prompts'], queryFn: async () => (await api.get<{ data: PromptRow[] }>('/ai/prompts')).data });
  const [name, setName] = useState('chat.system');
  const [locale, setLocale] = useState<Locale>('en');
  const [body, setBody] = useState('');
  const current = prompts.data?.find((p) => p.name === name && p.locale === locale);
  const names = [...new Set((prompts.data ?? []).map((p) => p.name))];
  const versions = useQuery({
    queryKey: [...root(), 'versions', name, locale],
    queryFn: async () => (await api.get<{ data: PromptVersion[] }>(`/ai/prompts/${name}/versions?locale=${locale}`)).data,
  });

  // Reset the editor whenever the effective prompt changes (switching prompt or locale, a save, a restore).
  useEffect(() => {
    if (current) setBody(current.body);
  }, [current?.body, current?.name, current?.locale]);

  const refresh = () => qc.invalidateQueries({ queryKey: root() });
  const save = useMutation({
    mutationFn: () => api.put(`/ai/prompts/${name}`, { locale, body }),
    onSuccess: async () => { await refresh(); notify.success(t('saved')); },
    onError: (e) => notify.error(e),
  });
  const restore = useMutation({
    mutationFn: (version: number) => api.post(`/ai/prompts/${name}/restore`, { locale, version }),
    onSuccess: async () => { await refresh(); notify.success(t('restored')); },
    onError: (e) => notify.error(e),
  });

  return (
    <div className="flex flex-col gap-4 py-4">
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('heading')}</h2>
        <p className="text-base text-fg-muted">{t('hint')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('prompt')}>
            {(id) => <Select id={id} value={name} onValueChange={setName} options={names.map((n) => ({ value: n, label: t(`names.${n === 'agent.system' ? 'agent' : 'chat'}`) }))} />}
          </Field>
          <Field label={t('locale')}>
            {(id) => <Select id={id} value={locale} onValueChange={(v) => setLocale(v as Locale)} options={LOCALES.map((l) => ({ value: l, label: t(`locales.${l}`) }))} />}
          </Field>
        </div>
        {current && current.resolvedLocale !== locale ? <Banner tone="info">{t('fallback', { locale: t(`locales.${current.resolvedLocale as Locale}`) })}</Banner> : null}
        <Field label={t('body')}>{(id) => <Textarea id={id} rows={8} className="font-mono text-sm" value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        {current ? <p className="text-sm text-fg-muted">{t('variables', { list: current.variables.map((v) => `{{${v}}}`).join(', ') })}</p> : null}
        <div className="flex items-center gap-2">
          <Button variant="primary" loading={save.isPending} disabled={!body.trim() || body === current?.body} onClick={() => save.mutate()}>{t('save')}</Button>
          {current ? <Badge>{current.isDefault ? t('builtin') : t('version', { n: current.version })}</Badge> : null}
        </div>
      </Card>
      <Card className="flex flex-col gap-2">
        <h3 className="text-md font-semibold">{t('history')}</h3>
        <ul className="flex flex-col divide-y divide-border">
          {(versions.data ?? []).map((v) => (
            <li key={v.version} className="flex items-start gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-base">
                  <span className="font-medium">{t('version', { n: v.version })}</span>
                  {v.builtin ? <Badge>{t('builtin')}</Badge> : null}
                  {v.version === current?.version ? <Badge tone="primary">{t('live')}</Badge> : null}
                  {v.createdAt ? <span className="text-sm text-fg-muted">{new Date(v.createdAt).toLocaleString()}</span> : null}
                </div>
                <p className="truncate text-sm text-fg-muted">{v.body}</p>
              </div>
              {v.version !== current?.version ? (
                <Button size="sm" variant="secondary" loading={restore.isPending} onClick={() => restore.mutate(v.version)}>{t('restore', { n: v.version })}</Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
