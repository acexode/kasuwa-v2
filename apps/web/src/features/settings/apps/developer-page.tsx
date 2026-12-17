'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { DownloadIcon, EmptyState, Skeleton, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { LoadError } from '@/shell/load-error';
import { relRowBtn, Surface } from '@/features/relay/relay-ui';
import { CardHead, TypeChip } from '@/features/channels/ch-ui';
import { Labelled, YouInput } from '../you-ui';
import { SettingsPage } from '../chrome';
import { CodeBlock, LetterMark } from '../integrations/intg-ui';
import { AppsTabs } from './apps-tabs';
import { useRegistrations } from './use-apps';

const CLI: [string, string][] = [
  ['npm i -g @kasuwa/cli', 'once'],
  ['kasuwa login', 'opens your browser'],
  ['kasuwa app dev', 'live reload in a sandbox'],
  ['kasuwa app apply', 'register or update this app'],
];

/** Settings → Apps → Developer: the apps this workspace has registered, the CLI steps, and manual publish or npm import. */
export function DeveloperPage() {
  const t = useTranslations('apps.developerPage');
  const ti = useTranslations('intg.apps.dev');
  const ta = useTranslations('apps');
  const qc = useQueryClient();
  const regs = useRegistrations();
  const file = useRef<HTMLInputElement>(null);
  const [manifest, setManifest] = useState('');
  const [npm, setNpm] = useState('');
  const [drag, setDrag] = useState(false);
  const npmOk = npm.trim().length > 0 && npm.trim().length <= 214 && /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/.test(npm.trim());
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'apps', 'registrations') });

  const publish = useMutation({
    mutationFn: (text: string) => {
      let manifest: unknown;
      try { manifest = JSON.parse(text); } catch { return Promise.reject(new Error(t('manifestInvalid'))); }
      return api.post('/apps/registrations', { manifest });
    },
    onSuccess: () => { notify.success(t('published')); setManifest(''); refresh(); },
    onError: (e) => notify.error(e),
  });
  const importNpm = useMutation({
    mutationFn: () => api.post('/apps/marketplace/import', { npm: npm.trim() }),
    onSuccess: () => { notify.success(t('imported')); setNpm(''); refresh(); },
    onError: (e) => notify.error(e),
  });
  const read = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    setManifest(text);
  };

  return (
    <SettingsPage
      wide
      title={ta('title')}
      description={ti('description')}
      tabs={<AppsTabs active="developer" />}
      aside={
        <Surface className="flex flex-col gap-3 p-5">
          <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{ti('cliTitle')}</span>
          <CodeBlock label={ti('cliTitle')}>
            {CLI.map(([cmd, note]) => <span key={cmd} className="block"><span className="text-jade">$</span> {cmd} <span className="text-rail-text">{`# ${note}`}</span></span>)}
          </CodeBlock>
        </Surface>
      }
    >
      <Surface className="flex flex-col gap-4 p-6">
        <CardHead title={t('registrations')} />
        {regs.isPending ? <Skeleton className="h-16 w-full" /> : null}
        {regs.error ? <LoadError error={regs.error} onRetry={() => void regs.refetch()} /> : null}
        {regs.data?.length === 0 ? <EmptyState title={t('none.title')} description={t('none.description')} /> : null}
        <ul className="m-0 flex list-none flex-col gap-0 p-0">
          {regs.data?.map((r) => (
            <li key={r.id} className="flex items-center gap-3 border-t border-divider py-3 first:border-t-0">
              <LetterMark name={r.name} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[15px] font-semibold">{r.name}</span>
                <span className="truncate font-mono text-[12px] text-slate">{r.slug} · {r.isPublic ? t('public') : ti('private')}</span>
              </div>
              <span className="font-mono text-[13px] tabular-nums">{r.latestVersion ?? '—'}</span>
              <TypeChip tone="jade">{ti('live')}</TypeChip>
              <TypeChip>{r.sourceType}</TypeChip>
            </li>
          ))}
        </ul>
      </Surface>

      <Surface className="flex flex-col gap-4 p-6">
        <CardHead title={ti('otherTitle')} hint={ti('otherHint')} />
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void read(e.dataTransfer.files[0]); }}
          className={`flex flex-col items-center gap-2 rounded-[12px] border border-dashed px-6 py-8 text-center ${drag ? 'border-jade bg-jade-tint' : 'border-ring-control bg-surface-sunken'}`}
        >
          <DownloadIcon size={18} aria-hidden />
          <span className="text-[14px]">{ti('drop')} <button type="button" className="border-0 bg-transparent p-0 font-semibold text-jade-link hover:underline" onClick={() => file.current?.click()}>{ti('choose')}</button></span>
          <span className="text-[13px] text-slate">{ti('checked')}</span>
          <input ref={file} type="file" accept="application/json,.json" aria-label={ti('choose')} className="hidden" onChange={(e) => void read(e.target.files?.[0])} />
        </div>
        {manifest ? (
          <Labelled label={t('manifest')}>{(id) => <Textarea id={id} rows={8} value={manifest} onChange={(e) => setManifest(e.target.value)} className="w-full p-3 font-mono text-[13px]" />}</Labelled>
        ) : null}
        {manifest ? <div><button type="button" className={relRowBtn} disabled={publish.isPending} onClick={() => publish.mutate(manifest)}>{t('publish')}</button></div> : null}
        <div className="flex flex-col gap-1.5">
          <Labelled label={ti('npmLabel')} hint={t('npmHint')} error={!npm.trim() || npmOk ? undefined : t('npmInvalid')}>
            {(id) => (
              <div className="flex gap-2">
                <YouInput id={id} value={npm} onChange={(e) => setNpm(e.target.value)} placeholder="@acme/kasuwa-widgets" className="font-mono" />
                <button type="button" className="inline-flex h-10 shrink-0 items-center rounded-[10px] border border-ring-control bg-surface px-4 text-md font-medium text-ink hover:bg-surface-sunken disabled:opacity-50" disabled={!npmOk || importNpm.isPending} onClick={() => importNpm.mutate()}>{t('import')}</button>
              </div>
            )}
          </Labelled>
        </div>
      </Surface>
    </SettingsPage>
  );
}
