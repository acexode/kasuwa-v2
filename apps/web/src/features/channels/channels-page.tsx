'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';

export type Account = { id: string; kind: string; provider: string; name: string; identifier: string | null; status: string; qualityRating: string | null; webhookUrl: string; credentialKeys: string[] };
type Provider = { kind: string; provider: string };
type Template = { id: string; name: string; language: string; category: string; status: string; submitted?: boolean; reason?: string | null };

const KINDS = ['WHATSAPP', 'SMS', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'TELEGRAM'];
/** Credential fields each provider needs; the API stores them encrypted and never returns them. */
export const CREDENTIAL_FIELDS: Record<string, string[]> = {
  meta_cloud: ['accessToken', 'appSecret', 'verifyToken', 'wabaId'],
  africastalking: ['username', 'apiKey'],
  termii: ['apiKey'],
  twilio: ['accountSid', 'authToken'],
  meta_messenger: ['accessToken', 'appSecret', 'verifyToken'],
  meta_instagram: ['accessToken', 'appSecret', 'verifyToken'],
  telegram_bot: ['botToken', 'secretToken'],
};

const useChannelsKey = () => qk(getTenant(), 'channels');

function Templates({ accountId }: { accountId: string }) {
  const t = useTranslations('channels');
  const qc = useQueryClient();
  const key = useChannelsKey();
  const list = useQuery({ queryKey: [...key, 'templates', accountId], queryFn: async () => (await api.get<{ data: Template[] }>('/channels/templates', { query: { accountId } })).data });
  const sync = useMutation({
    mutationFn: () => api.post<{ data: { synced: number } }>(`/channels/accounts/${accountId}/sync-templates`, {}),
    onSuccess: (r) => { notify.success(t('synced', { count: r.data.synced })); void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => notify.error(e),
  });
  const submit = useMutation({
    mutationFn: (id: string) => api.post(`/channels/templates/${id}/submit`, {}),
    onSuccess: () => { notify.success(t('submitted')); void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => { notify.error(e); void qc.invalidateQueries({ queryKey: key }); },
  });
  const addStandard = useMutation({
    mutationFn: () => api.post('/channels/templates/standard', {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (e) => notify.error(e),
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2"><h3 className="text-sm font-medium">{t('templates')}</h3><Button size="sm" onClick={() => sync.mutate()}>{t('sync')}</Button><Button size="sm" onClick={() => addStandard.mutate()}>{t('addStandard')}</Button></div>
      {list.isLoading ? <Skeleton className="h-8" /> : (list.data ?? []).map((x) => (
        <div key={x.id} className="flex items-center gap-2 text-sm"><span>{x.name}</span><span className="text-fg-muted">{x.language}</span><Tag>{t(`category.${x.category}`)}</Tag><Tag color={x.status === 'APPROVED' ? 'green' : x.status === 'REJECTED' ? 'red' : 'amber'}>{t(`templateStatus.${x.status}`)}</Tag>
          {x.submitted === false && <Button size="sm" loading={submit.isPending && submit.variables === x.id} onClick={() => submit.mutate(x.id)}>{t('submit')}</Button>}
          {x.reason && <span className="text-fg-muted" role="alert">{x.reason}</span>}
        </div>
      ))}
    </div>
  );
}

export function ChannelsPage() {
  const t = useTranslations('channels');
  const qc = useQueryClient();
  const key = useChannelsKey();
  const accounts = useQuery({ queryKey: [...key, 'accounts'], queryFn: async () => (await api.get<{ data: Account[] }>('/channels/accounts')).data });
  const providers = useQuery({ queryKey: [...key, 'providers'], queryFn: async () => (await api.get<{ data: Provider[] }>('/channels/providers')).data });
  const [kind, setKind] = useState('WHATSAPP');
  const [provider, setProvider] = useState('');
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [creds, setCreds] = useState<Record<string, string>>({});
  const options = (providers.data ?? []).filter((p) => p.kind === kind && p.provider !== 'fake');
  const chosen = provider && options.some((o) => o.provider === provider) ? provider : (options[0]?.provider ?? '');
  const create = useMutation({
    mutationFn: () => api.post('/channels/accounts', { kind, provider: chosen, name, identifier: identifier || undefined, credentials: creds }),
    onSuccess: () => { notify.success(t('created')); setName(''); setIdentifier(''); setCreds({}); void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => notify.error(e),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/channels/accounts/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('add')}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('kind')}>{(id) => <Select id={id} value={kind} onValueChange={(v) => { setKind(v); setProvider(''); }} options={KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))} />}</Field>
          <Field label={t('provider')}>{(id) => <Select id={id} value={chosen} onValueChange={setProvider} options={options.map((o) => ({ value: o.provider, label: t(`providers.${o.provider}`) }))} />}</Field>
          <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('identifier')} hint={t('identifierHint')}>{(id) => <Input id={id} value={identifier} onChange={(e) => setIdentifier(e.target.value)} />}</Field>
          {(CREDENTIAL_FIELDS[chosen] ?? []).map((f) => (
            <Field key={f} label={t(`credential.${f}`)}>{(id) => <Input id={id} type="password" autoComplete="off" value={creds[f] ?? ''} onChange={(e) => setCreds({ ...creds, [f]: e.target.value })} />}</Field>
          ))}
        </div>
        <div><Button variant="primary" disabled={!name || !chosen || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button></div>
      </Card>

      {accounts.isLoading ? <Skeleton className="h-24" /> : (accounts.data ?? []).length === 0 ? <p className="text-fg-muted">{t('none')}</p> : (accounts.data ?? []).map((a) => (
        <Card key={a.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <strong>{a.name}</strong><Tag>{t(`kinds.${a.kind}`)}</Tag><span className="text-sm text-fg-muted">{a.provider}{a.identifier ? ` · ${a.identifier}` : ''}</span>
            {a.qualityRating && <Tag color={a.qualityRating === 'GREEN' ? 'green' : a.qualityRating === 'RED' ? 'red' : 'amber'}>{a.qualityRating}</Tag>}
            <Tag color={a.status === 'ACTIVE' ? 'green' : 'gray'}>{t(`status.${a.status}`)}</Tag>
            <Button className="ml-auto" size="sm" variant="danger" onClick={() => remove.mutate(a.id)}>{t('remove')}</Button>
          </div>
          <div className="text-xs text-fg-muted"><span className="font-medium">{t('webhook')}: </span><code className="break-all">{a.webhookUrl}</code></div>
          {a.kind === 'WHATSAPP' && <Templates accountId={a.id} />}
        </Card>
      ))}
    </div>
  );
}
