'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAction, useList } from '@/features/email/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Rec = { type: string; host: string; value: string; priority?: number; purpose: string; verified?: boolean };
type Domain = { id: string; domain: string; status: 'pending' | 'verified' | 'failed'; records: Rec[] };

/** The domains list and add form without page chrome; reused by the Communication settings tabs. */
export function SendingDomainsPanel() {
  const t = useTranslations('accounts.domains');
  const { data } = useList<Domain>('/sending-domains');
  const [domain, setDomain] = useState('');
  const create = useAction(() => api.post('/sending-domains', { domain }), { success: t('added'), onDone: () => setDomain('') });
  const verify = useAction((id: string) => api.post(`/sending-domains/${id}/verify`));
  const remove = useAction((id: string) => api.delete(`/sending-domains/${id}`));
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (domain) create.mutate(undefined); }}>
          <Field label={t('domain')} className="flex-1">{(id) => <Input id={id} placeholder="mail.example.com" value={domain} onChange={(e) => setDomain(e.target.value)} />}</Field>
          <Button type="submit" variant="primary" loading={create.isPending}>{t('add')}</Button>
        </form>
      </Card>
      {data?.map((d) => (
        <Card key={d.id} className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <strong>{d.domain}</strong>
            <Tag color={d.status === 'verified' ? 'green' : d.status === 'failed' ? 'red' : 'amber'}>{t(`status.${d.status}`)}</Tag>
            <Button size="sm" className="ml-auto" loading={verify.isPending} onClick={() => verify.mutate(d.id)}>{t('verify')}</Button>
            <Button size="sm" variant="danger" onClick={() => remove.mutate(d.id)}>{t('remove')}</Button>
          </div>
          <p className="text-sm text-fg-muted">{t('instructions')}</p>
          <table className="w-full text-left text-sm">
            <thead><tr><th>{t('type')}</th><th>{t('host')}</th><th>{t('value')}</th><th /></tr></thead>
            <tbody>
              {d.records.map((r) => (
                <tr key={`${r.type}${r.host}${r.value}`} className="border-t border-border align-top">
                  <td className="py-1 pr-2">{r.type}{r.priority !== undefined ? ` (${r.priority})` : ''}</td>
                  <td className="py-1 pr-2 break-all">{r.host}</td>
                  <td className="py-1 pr-2 break-all font-mono">{r.value}</td>
                  <td className="py-1"><Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(r.value)}>{t('copy')}</Button>{r.verified && <Tag color="green">OK</Tag>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  );
}

export function SendingDomainsPage() {
  const t = useTranslations('accounts.domains');
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <SendingDomainsPanel />
    </div>
  );
}
