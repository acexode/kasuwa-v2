'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { PlusIcon, cn, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { Pill, Seg } from '@/features/relay/relay-ui';
import { SaveBar, SettingsPage } from '../chrome';
import { AsideCard } from '../you-ui';
import { capsLabel } from './ai-ui';

export type PromptRow = { name: string; locale: string; resolvedLocale: string; version: number; body: string; isDefault: boolean; variables: string[] };
export type PromptVersion = { version: number; locale: string; body: string; builtin: boolean; createdAt: string | null };

const LOCALES = ['en', 'fr', 'pcm'] as const;
type Locale = (typeof LOCALES)[number];
const root = () => qk(getTenant(), 'ai-admin');
/** Order of the list; the API only returns names the workspace may rewrite. */
export const PROMPT_ORDER = ['chat.system', 'agent.system', 'reply.draft', 'call.summary', 'record.summary'];
/** Names in the copy are keyed without the dot. */
export const promptKey = (name: string) => name.replace(/\..*$/, '');

/** Pure: put `{{name}}` into the text at the caret (or the end when there is no caret). */
export function insertVariable(text: string, name: string, caret: number | null): { text: string; caret: number } {
  const at = caret === null ? text.length : Math.min(Math.max(caret, 0), text.length);
  const token = `{{${name}}}`;
  return { text: text.slice(0, at) + token + text.slice(at), caret: at + token.length };
}

/** Tenant-level prompts. Every save is a new version; restoring republishes an older body. */
export function PromptsPage() {
  const t = useTranslations('w20f.prompts');
  const f = useFormat();
  const qc = useQueryClient();
  const prompts = useQuery({ queryKey: [...root(), 'prompts'], queryFn: async () => (await api.get<{ data: PromptRow[] }>('/ai/prompts')).data });
  const [name, setName] = useState('chat.system');
  const [locale, setLocale] = useState<Locale>('en');
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const rows = prompts.data ?? [];
  const names = PROMPT_ORDER.filter((n) => rows.some((r) => r.name === n));
  const current = rows.find((p) => p.name === name && p.locale === locale);
  const versions = useQuery({
    queryKey: [...root(), 'versions', name, locale],
    queryFn: async () => (await api.get<{ data: PromptVersion[] }>(`/ai/prompts/${name}/versions?locale=${locale}`)).data,
  });
  const key = `${name}|${locale}|${current?.version ?? 0}`;
  const text = edit && edit.key === key ? edit.text : (current?.body ?? '');
  const dirty = !!current && !!edit && edit.key === key && edit.text !== current.body;

  const refresh = () => qc.invalidateQueries({ queryKey: root() });
  const save = useMutation({
    mutationFn: () => api.put(`/ai/prompts/${name}`, { locale, body: text }),
    onSuccess: async () => { await refresh(); setEdit(null); notify.success(t('saved')); },
    onError: (e) => notify.error(e),
  });
  const restore = useMutation({
    mutationFn: (version: number) => api.post(`/ai/prompts/${name}/restore`, { locale, version }),
    onSuccess: async () => { await refresh(); setEdit(null); notify.success(t('restored')); },
    onError: (e) => notify.error(e),
  });

  const label = (n: string) => t(`names.${promptKey(n)}.title`);
  const status = (n: string) => {
    const r = rows.find((x) => x.name === n && x.locale === 'en');
    return r && !r.isDefault ? t('edited', { n: r.version }) : t('builtinShort');
  };
  const insert = (v: string) => {
    const el = area.current;
    const r = insertVariable(text, v, el ? el.selectionStart : null);
    setEdit({ key, text: r.text });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.caret, r.caret); });
  };

  return (
    <SettingsPage
      title={t('title')}
      description={t('description')}
      aside={
        <AsideCard title={t('versions.title')} className="!gap-3.5">
          {(versions.data ?? []).map((v) => {
            const live = v.version === current?.version;
            return (
              <div key={v.version} className="flex flex-col gap-0.5 text-[13px]">
                <span className="flex items-center gap-1.5">
                  <b className="font-mono font-semibold">v{v.version}</b>
                  {live ? <Pill>{t('versions.live')}</Pill> : null}
                  <span className="flex-1" />
                  {!live ? <button type="button" aria-label={t('versions.restoreVersion', { n: v.version })} disabled={restore.isPending} onClick={() => restore.mutate(v.version)} className="rounded-tag text-[12px] font-semibold text-jade-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus">{t('versions.restore')}</button> : null}
                </span>
                <span className="truncate text-slate-strong">{v.body}</span>
                <span className="text-[12px] text-slate">{v.builtin ? t('builtinShort') : v.createdAt ? f.date(v.createdAt, 'medium') : ''}</span>
              </div>
            );
          })}
          {versions.isSuccess && (versions.data ?? []).length === 0 ? <span className="text-[13px] text-slate">{t('versions.none')}</span> : null}
        </AsideCard>
      }
    >
      <div className="grid grid-cols-[260px_minmax(0,1fr)] items-start gap-6 max-md:grid-cols-1">
        <div className="flex flex-col gap-1" role="list" aria-label={t('listLabel')}>
          {names.map((n) => (
            <button key={n} type="button" role="listitem" aria-current={n === name} onClick={() => setName(n)} className={cn('flex flex-col gap-0.5 rounded-nav px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', n === name ? 'bg-surface shadow-[0_0_0_1px_var(--k-ring)]' : 'hover:bg-surface')}>
              <span className="text-[14px] font-semibold">{label(n)}</span>
              <span className="text-[12px] text-slate">{t(`names.${promptKey(n)}.where`)} · {status(n)}</span>
            </button>
          ))}
        </div>
        <section className="flex min-w-0 flex-col gap-3.5 rounded-card bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[16px] font-semibold">{label(name)}</span>
              <span className="text-[13px] text-slate">{t(`names.${promptKey(name)}.used`)}</span>
            </span>
            <Seg label={t('locale')} value={locale} onChange={setLocale} options={LOCALES.map((l) => ({ value: l, label: t(`locales.${l}`) }))} />
          </div>
          {current && current.resolvedLocale !== locale ? <p className="m-0 text-[13px] text-champagne-text">{t('fallback', { locale: t(`locales.${current.resolvedLocale as Locale}`) })}</p> : null}
          <Textarea ref={area} aria-label={t('text')} rows={9} value={text} onChange={(e) => setEdit({ key, text: e.target.value })} className="min-h-[200px] p-4 leading-[1.7]" />
          {current && current.variables.length ? (
            <>
              <span className={capsLabel}>{t('insert')}</span>
              <div className="flex flex-wrap gap-1.5">
                {current.variables.map((v) => (
                  <button key={v} type="button" onClick={() => insert(v)} className="inline-flex h-7 items-center gap-1 rounded-full bg-surface px-2.5 font-mono text-[12px] text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
                    <PlusIcon size={12} aria-hidden />{v}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </section>
      </div>
      <SaveBar
        dirty={dirty}
        canSave={!!text.trim()}
        saving={save.isPending}
        summary={`${label(name)} · ${t(`locales.${locale}`)}`}
        onDiscard={() => setEdit(null)}
        onSave={() => (text.trim() ? save.mutate() : notify.error(t('empty')))}
      />
    </SettingsPage>
  );
}
