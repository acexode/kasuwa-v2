'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { renderTree } from './renderer';
import { handleRpc } from './rpc';
import { buildFrameHtml, IFRAME_SANDBOX } from './sandbox';
import { validateUiTree, type UiTree } from './ui-tree';

type ComponentSource = { name: string; universalId: string; code: string; slots: string[] };

type FromWorker =
  | { t: 'ready' }
  | { t: 'tree'; tree: unknown }
  | { t: 'rpc'; id: string; method: string; args: unknown[] }
  | { t: 'error'; message: string };

const newChannel = () => (globalThis.crypto?.randomUUID?.() ?? `c${Math.random().toString(36).slice(2)}${Date.now()}`);

export type FrontComponentHostProps = {
  installationId: string;
  /** Front component universal id (or name). */
  componentId: string;
  props?: Record<string, unknown>;
  className?: string;
};

/**
 * Renders an installed app's front component. Used by S4's CUSTOM widget slot and by custom settings pages:
 * `<FrontComponentHost installationId=... componentId=... props={{ recordId }} />`.
 */
export function FrontComponentHost({ installationId, componentId, props, className }: FrontComponentHostProps) {
  const t = useTranslations('apps');
  const router = useRouter();
  const tenant = getTenant() ?? '';
  const source = useQuery({
    queryKey: qk(tenant, 'apps', installationId, 'front-component', componentId),
    queryFn: async () => (await api.get<{ data: ComponentSource }>(`/apps/installed/${installationId}/front-components/${componentId}`)).data,
    staleTime: 60_000,
  });
  const [tree, setTree] = useState<UiTree | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const channel = useMemo(newChannel, [source.data?.code]);
  const srcDoc = useMemo(() => (source.data ? buildFrameHtml(source.data.code, channel) : null), [source.data, channel]);

  // Latest props reach the worker without remounting the frame.
  const propsRef = useRef(props);
  propsRef.current = props;
  const post = (data: unknown) => frame.current?.contentWindow?.postMessage({ channel, data }, '*');

  useEffect(() => {
    if (!srcDoc) return;
    const onMessage = (e: MessageEvent) => {
      // Only this component's own frame, on this component's own channel.
      if (e.source !== frame.current?.contentWindow || !e.data || e.data.channel !== channel) return;
      const m = e.data.data as FromWorker;
      switch (m.t) {
        case 'ready': post({ t: 'init', props: propsRef.current ?? {} }); break;
        case 'tree':
          try { setTree(validateUiTree(m.tree)); setError(null); } catch (err) { setError((err as Error).message); }
          break;
        case 'error': setError(m.message); break;
        case 'rpc':
          void handleRpc(m.method, Array.isArray(m.args) ? m.args : [], {
            tenant, api: { get: api.get, post: api.post, patch: api.patch, delete: api.delete } as never,
            navigate: (href) => router.push(href), toast: (msg) => void notify.info(msg),
          }).then((value) => post({ t: 'rpc-result', id: m.id, ok: true, value }), (err: Error) => post({ t: 'rpc-result', id: m.id, ok: false, error: err.message }));
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- post/router are stable enough; the frame is keyed by channel
  }, [srcDoc, channel]);

  useEffect(() => { if (tree) post({ t: 'init', props: props ?? {} }); }, [JSON.stringify(props ?? {})]); // eslint-disable-line react-hooks/exhaustive-deps

  if (source.isPending) return <Skeleton className="h-24 w-full" />;
  if (source.error || !source.data) return <Banner tone="danger" title={t('componentLoadError')}>{source.error?.message}</Banner>;
  return (
    <div className={className}>
      <iframe ref={frame} title={source.data.name} sandbox={IFRAME_SANDBOX} srcDoc={srcDoc ?? ''} className="hidden" aria-hidden tabIndex={-1} />
      {error ? <Banner tone="danger" title={t('componentError')}>{error}</Banner> : null}
      {tree ? renderTree(tree, (id, payload) => post({ t: 'event', id, payload })) : error ? null : <Skeleton className="h-24 w-full" />}
    </div>
  );
}
