'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, Input, NumberInput, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useAction, useData } from '../security/use-s1';

type Workspace = { name: string; slug: string; logoUrl: string | null; defaultLocale: string; defaultCurrency: string; defaultTimeZone: string; trashRetentionDays: number; embedAllowlist: string[] };
type Domain = { domain: string; verified: boolean; tlsStatus: string; dns: { type: string; name: string; value: string; purpose: string }[] } | null;

export function DomainCard() {
  const t = useTranslations('access');
  const q = useData<Domain>('/workspace/domain');
  const [domain, setDomain] = useState('');
  const set = useAction(() => api.put('/workspace/domain', { domain }));
  const verify = useAction(() => api.post('/workspace/domain/verify'), () => notify.success(t('workspace.domainVerified')));
  const remove = useAction(() => api.delete('/workspace/domain'));
  const d = q.data;
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">{t('workspace.customDomain')}</h2>
      {d ? (
        <>
          <p>{d.domain} · {d.verified ? t('domains.verified') : t('workspace.unverified')} · TLS: {d.tlsStatus}</p>
          {!d.verified && (
            <div className="text-sm">
              <p className="mb-1 text-fg-muted">{t('workspace.dnsHelp')}</p>
              {d.dns.map((r) => <p key={r.name + r.type}><code>{r.type} {r.name} {r.value}</code></p>)}
            </div>
          )}
          <div className="flex gap-2">
            {!d.verified && <Button variant="primary" loading={verify.isPending} onClick={() => verify.mutate()}>{t('domains.verify')}</Button>}
            <Button variant="ghost" onClick={() => remove.mutate()}>{t('sso.remove')}</Button>
          </div>
        </>
      ) : (
        <div className="flex items-end gap-2">
          <Field label={t('domains.domain')} className="flex-1">{(id) => <Input id={id} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="crm.example.com" />}</Field>
          <Button variant="primary" disabled={!domain} onClick={() => set.mutate()}>{t('workspace.connect')}</Button>
        </div>
      )}
    </Card>
  );
}

export function WorkspacePage() {
  const t = useTranslations('access');
  const q = useData<Workspace>('/workspace');
  const [w, setW] = useState<Workspace | null>(null);
  const [embed, setEmbed] = useState('');
  useEffect(() => { if (q.data) { setW(q.data); setEmbed(q.data.embedAllowlist.join('\n')); } }, [q.data]);
  const save = useAction(() => w ? api.patch('/workspace', {
    name: w.name, logoUrl: w.logoUrl || null, defaultLocale: w.defaultLocale, defaultCurrency: w.defaultCurrency, defaultTimeZone: w.defaultTimeZone,
    trashRetentionDays: w.trashRetentionDays, embedAllowlist: embed.split(/[\s,]+/).filter(Boolean),
  }) : Promise.resolve(), () => notify.success(t('saved')));
  if (!w) return null;
  const set = (k: keyof Workspace) => (e: { target: { value: string } }) => setW({ ...w, [k]: e.target.value });
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('workspace.title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('workspace.title')}</h1>
      <Card className="flex flex-col gap-3">
        <Field label={t('workspace.name')}>{(id) => <Input id={id} value={w.name} onChange={set('name')} />}</Field>
        <Field label={t('workspace.slug')} hint={t('workspace.slugHint')}>{(id) => <Input id={id} disabled value={w.slug} />}</Field>
        <Field label={t('workspace.logo')}>{(id) => <Input id={id} value={w.logoUrl ?? ''} onChange={set('logoUrl')} placeholder="https://" />}</Field>
        <Field label={t('workspace.locale')}>{(id) => <Input id={id} value={w.defaultLocale} onChange={set('defaultLocale')} />}</Field>
        <Field label={t('workspace.currency')}>{(id) => <Input id={id} value={w.defaultCurrency} onChange={set('defaultCurrency')} />}</Field>
        <Field label={t('workspace.timeZone')}>{(id) => <Input id={id} value={w.defaultTimeZone} onChange={set('defaultTimeZone')} />}</Field>
        <Field label={t('workspace.trash')}>{() => <NumberInput value={w.trashRetentionDays} onValueChange={(n) => setW({ ...w, trashRetentionDays: n ?? 30 })} />}</Field>
        <Field label={t('workspace.embed')} hint={t('workspace.embedHint')}>{(id) => <Textarea id={id} rows={3} value={embed} onChange={(e) => setEmbed(e.target.value)} />}</Field>
        <div><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{t('save')}</Button></div>
      </Card>
      <DomainCard />
    </div>
  );
}
