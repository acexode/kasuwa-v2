'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Sheet, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { relPrimary } from '@/features/relay/relay-ui';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { btnSecondary36 } from './connect-sheet';
import { useChannelAction, type Account } from './ch-data';

export type MetaKind = 'WHATSAPP' | 'MESSENGER' | 'INSTAGRAM';
export const META_PROVIDER_KIND: Record<string, MetaKind> = { meta_cloud: 'WHATSAPP', meta_messenger: 'MESSENGER', meta_instagram: 'INSTAGRAM' };
type MetaStatus = { configured: boolean; needs: string[] };
type Session = { id: string; kind: MetaKind; provider: string; assets: { id: string; label: string; detail: string | null }[] };

const radio = (on: boolean) => (on ? 'size-4 flex-none rounded-full border-[5px] border-jade' : 'size-4 flex-none rounded-full border-[1.5px] border-ring-control');

/** The "Continue with Facebook" button: sends the browser to Meta's sign-in, or says what the server still needs when Meta is not set up. */
export function FacebookSignIn({ kind }: { kind: MetaKind }) {
  const tc = useTranslations('chan.connect');
  const status = useQuery({ queryKey: qk(getTenant(), 'channels', 'meta-status'), queryFn: async () => (await api.get<{ data: MetaStatus }>('/channels/meta/oauth/status')).data });
  const start = useMutation({
    mutationFn: async () => (await api.get<{ data: { url: string } }>('/channels/meta/oauth/start', { query: { kind } })).data.url,
    onSuccess: (url) => { window.location.assign(url); },
    onError: (e) => notify.error(e),
  });
  const ready = status.data?.configured === true;
  return (
    <>
      <button type="button" disabled={!ready || start.isPending} onClick={() => start.mutate()} className="flex h-11 items-center justify-center gap-2.5 rounded-[10px] border-0 bg-ch-facebook text-[14px] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50">{tc('facebook')}</button>
      <span className="text-[12px] leading-normal text-slate">{status.data && !ready ? tc('facebookNotSetUp', { needs: status.data.needs.join(', ') }) : tc('facebookNote')}</span>
    </>
  );
}

/** Opens after Meta sends the browser back (`?metaConnect=<session>`): pick the number or Page to connect. Meta errors (`?metaError=`) become a toast. */
export function MetaConnectSheet({ sessionId, error, onClose, onCreated }: { sessionId: string | null; error: string | null; onClose: () => void; onCreated?: (a: Account) => void }) {
  const t = useTranslations('channels');
  const tc = useTranslations('chan.connect');
  const [assetId, setAssetId] = useState('');
  const [name, setName] = useState('');
  const session = useQuery({
    queryKey: qk(getTenant(), 'channels', 'meta-session', sessionId ?? ''), enabled: !!sessionId, retry: false,
    queryFn: async () => (await api.get<{ data: Session }>(`/channels/meta/oauth/sessions/${sessionId}`)).data,
  });
  useEffect(() => { if (error) { notify.error(new Error(error)); onClose(); } }, [error]);
  useEffect(() => { const first = session.data?.assets[0]; if (first) { setAssetId(first.id); setName(first.label); } }, [session.data]);
  const connect = useChannelAction(
    () => api.post<{ data: Account }>(`/channels/meta/oauth/sessions/${sessionId}/connect`, { assetId, name: name.trim() || undefined }),
    { success: t('created'), onDone: (r) => { onClose(); onCreated?.(r.data); } },
  );
  const footer = (
    <>
      <button type="button" className={btnSecondary36} onClick={onClose}>{tc('cancel')}</button>
      <button type="button" className={relPrimary} disabled={!assetId || connect.isPending} onClick={() => connect.mutate(undefined)}>{t('create')}</button>
    </>
  );
  return (
    <Sheet open={!!sessionId} onOpenChange={(o) => { if (!o) onClose(); }} title={tc('metaPick.title')} subtitle={session.data ? tc(`kinds.${session.data.kind}`) : undefined} closeLabel={tc('close')} className="!max-w-[480px]" footer={footer}>
      <div className="flex flex-col gap-4 p-6">
        {session.isLoading ? <Skeleton className="h-24 w-full" /> : session.isError ? <p className="m-0 text-[14px] text-slate-strong">{tc('metaPick.expired')}</p> : (
          <>
            <p className="m-0 text-[14px] leading-normal text-slate-strong">{tc('metaPick.body')}</p>
            <div role="radiogroup" aria-label={tc('metaPick.title')} className="flex flex-col gap-2">
              {session.data?.assets.map((a) => {
                const on = a.id === assetId;
                return (
                  <button key={a.id} type="button" role="radio" aria-checked={on} onClick={() => { setAssetId(a.id); setName(a.label); }}
                    className={`flex items-center gap-3 rounded-[10px] p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus ${on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}>
                    <span aria-hidden className={radio(on)} />
                    <span className="flex min-w-0 flex-1 flex-col"><span className="text-[14px] font-semibold">{a.label}</span>{a.detail && <span className="text-[12px] text-slate">{a.detail}</span>}</span>
                  </button>
                );
              })}
            </div>
            <Labelled label={t('name')}>{(id) => <YouInput id={id} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />}</Labelled>
          </>
        )}
      </div>
    </Sheet>
  );
}
