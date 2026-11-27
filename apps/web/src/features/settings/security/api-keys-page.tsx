'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, Card, Field, Input, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useAction, useData, type Role } from './use-s1';

type Key = { id: string; name: string; roleId: string; hint: string; expiresAt: string | null; revokedAt: string | null; lastUsedAt: string | null };

export function ApiKeysPage() {
  const t = useTranslations('access');
  const keys = useData<Key[]>('/api-keys');
  const roles = useData<Role[]>('/roles');
  const [name, setName] = useState('');
  const [roleId, setRoleId] = useState('');
  const [expires, setExpires] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const create = useAction(async () => {
    const r = await api.post<{ data: { token: string } }>('/api-keys', { name, roleId: roleId || roles.data?.[0]?.id, expiresAt: expires ? new Date(expires).toISOString() : null });
    setSecret(r.data.token);
    setName('');
  });
  const revoke = useAction((id: string) => api.delete(`/api-keys/${id}`));
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('keys.title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('keys.title')}</h1>
      {secret && (
        <Banner tone="warning" title={t('keys.copyNow')}>
          <code className="mt-2 block break-all">{secret}</code>
          <Button className="mt-2" size="sm" onClick={() => { void navigator.clipboard.writeText(secret); }}>{t('keys.copy')}</Button>
        </Banner>
      )}
      <Card className="flex flex-col gap-3">
        <Field label={t('keys.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('members.role')}>{(id) => <Select id={id} value={roleId || roles.data?.[0]?.id || ''} options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))} onValueChange={setRoleId} />}</Field>
        <Field label={t('keys.expires')} hint={t('keys.expiresHint')}>{(id) => <Input id={id} type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />}</Field>
        <div><Button variant="primary" disabled={!name} loading={create.isPending} onClick={() => create.mutate()}>{t('keys.create')}</Button></div>
      </Card>
      <Card className="divide-y divide-border p-0">
        {(keys.data ?? []).map((k) => (
          <div key={k.id} className="flex items-center gap-3 p-3">
            <div className="flex-1"><div className="font-medium">{k.name}</div><div className="text-sm text-fg-muted">{k.hint}{k.revokedAt ? ` · ${t('keys.revoked')}` : ''}</div></div>
            {!k.revokedAt && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(k.id)}>{t('keys.revoke')}</Button>}
          </div>
        ))}
      </Card>
    </div>
  );
}
