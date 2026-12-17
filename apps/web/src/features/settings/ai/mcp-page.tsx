'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, CopyIcon, Dialog, DropdownMenu, PlusIcon, Switch, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { isHttpUrl } from '@/lib/validate';
import { aiKeys, useAddMcpServer, useAiSettings, useDeleteMcpServer, useMcpKeys, useMcpServers, useSaveSettings, useSyncMcpServer, type McpServer } from '@/features/ai/api';
import { relRowBtn } from '@/features/relay/relay-ui';
import { SettingsPage } from '../chrome';
import { Labelled, YouInput } from '../you-ui';
import { moreBtnCls, MoreGlyph } from '../ws-ui';
import { aiCard, quietBtn, StatusDot, Tag } from './ai-ui';

/** Pure: the JSON an MCP client pastes into its config. The key is shown masked until the user makes one. */
export const clientConfig = (address: string, key = 'kmcp_••••'): string => JSON.stringify({ mcpServers: { kasuwa: { url: address, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);

/** Pure: how a connected server is doing. */
export const serverState = (s: Pick<McpServer, 'isActive' | 'lastSyncedAt'>): 'working' | 'unsynced' | 'off' => (!s.isActive ? 'off' : s.lastSyncedAt ? 'working' : 'unsynced');

const keyRow = 'grid min-h-11 grid-cols-[minmax(0,1fr)_112px_112px_40px] items-center gap-3 border-t border-divider text-[14px] max-md:grid-cols-[minmax(0,1fr)_auto_40px]';
const serverRow = 'grid min-h-14 grid-cols-[minmax(0,1fr)_72px_200px_136px_40px] items-center gap-3 border-t border-divider max-md:grid-cols-[minmax(0,1fr)_auto_40px]';

function CopyButton({ text, label, done }: { text: string; label: string; done: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={() => { void navigator.clipboard?.writeText(text); notify.success(done); }} className="inline-flex size-7 flex-none items-center justify-center rounded-menu text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus">
      <CopyIcon size={16} aria-hidden />
    </button>
  );
}

function NewKeyDialog({ open, onClose, address }: { open: boolean; onClose: () => void; address: string }) {
  const t = useTranslations('w20f.mcp.newKey');
  const tu = useTranslations('w20f.mcp.use');
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<{ key: string }>>('/mcp/api-keys', { label: label.trim() })).data,
    onSuccess: (d) => { setMade(d.key); void qc.invalidateQueries({ queryKey: aiKeys.mcpKeys }); },
    onError: (e) => notify.error(e),
  });
  const close = () => { setLabel(''); setMade(null); onClose(); };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={t('title')}
      description={made ? undefined : t('description')}
      footer={made ? <Button variant="primary" onClick={close}>{t('done')}</Button> : <><Button variant="secondary" onClick={close}>{t('cancel')}</Button><Button variant="primary" disabled={!label.trim()} loading={create.isPending} onClick={() => create.mutate()}>{t('create')}</Button></>}
    >
      {made ? (
        <div className="flex flex-col gap-3">
          <Banner tone="warning" title={t('once')}>
            <span className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all font-mono text-[12px]">{made}</code><CopyButton text={made} label={tu('copy')} done={tu('copied')} /></span>
          </Banner>
          <pre className="m-0 overflow-x-auto rounded-nav bg-rail p-3.5 font-mono text-[12px] leading-[1.7] text-rail-text-strong">{clientConfig(address, made)}</pre>
        </div>
      ) : (
        <Labelled label={t('label')}>{(id) => <YouInput id={id} autoFocus maxLength={80} value={label} placeholder={t('placeholder')} onChange={(e) => setLabel(e.target.value)} />}</Labelled>
      )}
    </Dialog>
  );
}

function AddServerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('w20f.mcp.addServer');
  const add = useAddMcpServer();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const close = () => { setName(''); setUrl(''); setToken(''); onClose(); };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={t('title')}
      description={t('description')}
      footer={
        <>
          <Button variant="secondary" onClick={close}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!name.trim() || !url.trim() || !/^https:\/\//i.test(url.trim()) || !isHttpUrl(url)} loading={add.isPending} onClick={() => add.mutate({ name: name.trim(), url: url.trim(), auth: token ? { type: 'bearer', token } : { type: 'none' } }, { onSuccess: () => { notify.success(t('added', { name })); close(); }, onError: (e) => notify.error(e) })}>{t('add')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Labelled label={t('name')}>{(id) => <YouInput id={id} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <Labelled label={t('url')} error={!url.trim() || (/^https:\/\//i.test(url.trim()) && isHttpUrl(url)) ? undefined : t('badUrl')}>{(id) => <YouInput id={id} value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />}</Labelled>
        <Labelled label={t('token')} hint={t('tokenHint')}>{(id) => <YouInput id={id} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />}</Labelled>
      </div>
    </Dialog>
  );
}

export function McpPage() {
  const t = useTranslations('w20f.mcp');
  const f = useFormat();
  const qc = useQueryClient();
  const settings = useAiSettings();
  const save = useSaveSettings();
  const servers = useMcpServers();
  const keys = useMcpKeys();
  const sync = useSyncMcpServer();
  const del = useDeleteMcpServer();
  const revoke = useMutation({ mutationFn: (id: string) => api.delete(`/mcp/api-keys/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.mcpKeys }), onError: (e) => notify.error(e) });
  const askConfirm = useConfirm();
  const [newKey, setNewKey] = useState(false);
  const [adding, setAdding] = useState(false);
  const enabled = settings.data?.mcpClientEnabled ?? false;
  const address = `${typeof window === 'undefined' ? '' : window.location.origin}/api/mcp`;
  const live = (keys.data ?? []).filter((k) => !k.revoked);

  return (
    <SettingsPage wide title={t('title')} description={t('description')}>
      <section className={cn(aiCard, '!gap-3')}>
        <div className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[16px] font-semibold">{t('use.title')}</span>
            <span className="text-[13px] text-slate">{t('use.description')}</span>
          </span>
          <button type="button" className={relRowBtn} onClick={() => setNewKey(true)}><PlusIcon size={16} aria-hidden />{t('use.newKey')}</button>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-[72px] flex-none text-[13px] font-medium">{t('use.address')}</span>
          <span className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-menu bg-surface-sunken pr-1 pl-2.5">
            <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-slate-strong">{address}</span>
            <CopyButton text={address} label={t('use.copy')} done={t('use.copied')} />
          </span>
        </div>
        <pre className="m-0 overflow-x-auto rounded-nav bg-rail px-4 py-3.5 font-mono text-[12px] leading-[1.7] text-rail-text-strong">{clientConfig(address)}</pre>
        <span className="pt-1 text-[13px] font-semibold">{t('use.keys')}</span>
        <div>
          {live.map((k) => (
            <div key={k.id} className={keyRow}>
              <span className="min-w-0 truncate font-medium">{k.label}</span>
              <span className="text-[13px] text-slate max-md:hidden">{k.createdAt ? f.relative(k.createdAt) : ''}</span>
              <Tag>{t('use.sameAsMe')}</Tag>
              <DropdownMenu align="end" trigger={<button type="button" aria-label={t('use.keyActions')} title={t('use.keyActions')} className={moreBtnCls}><MoreGlyph /></button>} items={[{ label: t('use.revoke'), danger: true, onSelect: async () => { if (await askConfirm({ title: t('use.revokeTitle', { name: k.label }), description: t('use.revokeBody'), danger: true })) revoke.mutate(k.id); } }]} />
            </div>
          ))}
          {keys.isSuccess && live.length === 0 ? <p className="m-0 border-t border-divider py-3 text-[13px] text-slate">{t('use.noKeys')}</p> : null}
        </div>
      </section>

      <section className={aiCard}>
        <div className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[16px] font-semibold">{t('bring.title')}</span>
            <span className="text-[13px] text-slate">{t('bring.description')}</span>
          </span>
          <Switch checked={enabled} disabled={!settings.data || save.isPending} onCheckedChange={(v) => save.mutate({ mcpClientEnabled: v }, { onError: (e) => notify.error(e) })} aria-label={t('bring.title')} />
        </div>
        {enabled ? (
          <>
            <div>
              {(servers.data ?? []).map((s) => {
                const st = serverState(s);
                return (
                  <div key={s.id} className={serverRow}>
                    <span className="flex min-w-0 items-center gap-3">
                      <span aria-hidden className="flex size-8 flex-none items-center justify-center rounded-nav bg-ai-server-disc text-[14px] font-bold text-white">{Array.from(s.name)[0]?.toUpperCase()}</span>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-[14px] font-semibold">{s.name}</span>
                        <span className="truncate text-[12px] text-slate">{s.url}</span>
                      </span>
                    </span>
                    <span className="text-right text-[14px] tabular-nums max-md:hidden">{t('bring.tools', { count: s.tools.length })}</span>
                    <span className="text-[13px] text-slate-strong max-md:hidden">{t('bring.ask')}</span>
                    <StatusDot tone={st === 'working' ? 'jade' : st === 'unsynced' ? 'champagne' : 'slate'}>{t(`bring.state.${st}`)}</StatusDot>
                    <DropdownMenu
                      align="end"
                      trigger={<button type="button" aria-label={t('bring.serverActions')} title={t('bring.serverActions')} className={moreBtnCls}><MoreGlyph /></button>}
                      items={[
                        { label: t('bring.sync'), onSelect: () => sync.mutate(s.id, { onSuccess: () => notify.success(t('bring.synced', { name: s.name })), onError: (e) => notify.error(e) }) },
                        { label: t('bring.remove'), danger: true, onSelect: async () => { if (await askConfirm({ title: t('bring.removeTitle', { name: s.name }), description: t('bring.removeBody'), danger: true })) del.mutate(s.id, { onError: (e) => notify.error(e) }); } },
                      ]}
                    />
                  </div>
                );
              })}
              {servers.isSuccess && (servers.data ?? []).length === 0 ? <p className="m-0 border-t border-divider py-3 text-[13px] text-slate">{t('bring.none')}</p> : null}
            </div>
            <button type="button" className={quietBtn} onClick={() => setAdding(true)}><PlusIcon size={16} aria-hidden />{t('bring.add')}</button>
          </>
        ) : (
          <p className="m-0 border-t border-divider pt-3 text-[13px] text-slate">{t('bring.off')}</p>
        )}
      </section>

      <NewKeyDialog open={newKey} onClose={() => setNewKey(false)} address={address} />
      <AddServerDialog open={adding} onClose={() => setAdding(false)} />
    </SettingsPage>
  );
}
