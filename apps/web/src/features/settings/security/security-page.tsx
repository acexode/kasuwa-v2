'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, Input, NumberInput, Select, Switch, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useAction, useData, type Role } from './use-s1';

type Policy = { minLength: number; requireUpper: boolean; requireLower: boolean; requireDigit: boolean; requireSymbol: boolean; historyCount: number; expiryDays: number | null };
type Settings = {
  require2fa: boolean; sessionIdleTimeoutMinutes: number | null; sessionAbsoluteLifetimeHours: number | null; passwordPolicy: Policy;
  ipAllowlist: string[]; ipBypassMemberIds: string[]; impersonationEnabled: boolean; ssoRequired: boolean;
};
type Provider = { id: string; kind: 'saml' | 'oidc'; name: string; domains: string[]; enabled: boolean };
type Domain = { id: string; domain: string; verified: boolean };

function SettingsCard() {
  const t = useTranslations('access');
  const q = useData<Settings>('/security/settings');
  const [s, setS] = useState<Settings | null>(null);
  const [ips, setIps] = useState('');
  useEffect(() => { if (q.data) { setS(q.data); setIps(q.data.ipAllowlist.join('\n')); } }, [q.data]);
  const save = useAction(() => {
    if (!s) return Promise.resolve();
    const p = s.passwordPolicy;
    return api.patch('/security/settings', {
      require2fa: s.require2fa, ssoRequired: s.ssoRequired, impersonationEnabled: s.impersonationEnabled,
      sessionIdleTimeoutMinutes: s.sessionIdleTimeoutMinutes, sessionAbsoluteLifetimeHours: s.sessionAbsoluteLifetimeHours,
      passwordMinLength: p.minLength, passwordRequireUpper: p.requireUpper, passwordRequireLower: p.requireLower, passwordRequireDigit: p.requireDigit,
      passwordRequireSymbol: p.requireSymbol, passwordHistoryCount: p.historyCount, passwordExpiryDays: p.expiryDays,
      ipAllowlist: ips.split(/[\s,]+/).filter(Boolean),
    });
  }, () => notify.success(t('saved')));
  if (!s) return null;
  const p = s.passwordPolicy;
  const setP = (patch: Partial<Policy>) => setS({ ...s, passwordPolicy: { ...p, ...patch } });
  const num = (v: number | null, fn: (n: number | null) => void) => (
    <NumberInput value={v} onValueChange={(n) => fn(n === null || Number.isNaN(n) ? null : n)} />
  );
  return (
    <>
      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('security.auth')}</h2>
        <Switch label={t('security.require2fa')} checked={s.require2fa} onCheckedChange={(v) => setS({ ...s, require2fa: v })} />
        <Switch label={t('security.ssoRequired')} checked={s.ssoRequired} onCheckedChange={(v) => setS({ ...s, ssoRequired: v })} />
        <Switch label={t('security.impersonation')} checked={s.impersonationEnabled} onCheckedChange={(v) => setS({ ...s, impersonationEnabled: v })} />
      </Card>
      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('security.password')}</h2>
        <Field label={t('security.minLength')}>{() => num(p.minLength, (n) => setP({ minLength: n ?? 10 }))}</Field>
        <div className="grid grid-cols-2 gap-2">
          <Switch label={t('security.upper')} checked={p.requireUpper} onCheckedChange={(v) => setP({ requireUpper: v })} />
          <Switch label={t('security.lower')} checked={p.requireLower} onCheckedChange={(v) => setP({ requireLower: v })} />
          <Switch label={t('security.digit')} checked={p.requireDigit} onCheckedChange={(v) => setP({ requireDigit: v })} />
          <Switch label={t('security.symbol')} checked={p.requireSymbol} onCheckedChange={(v) => setP({ requireSymbol: v })} />
        </div>
        <Field label={t('security.history')}>{() => num(p.historyCount, (n) => setP({ historyCount: n ?? 0 }))}</Field>
        <Field label={t('security.expiry')} hint={t('security.blankNever')}>{() => num(p.expiryDays, (n) => setP({ expiryDays: n }))}</Field>
      </Card>
      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('security.sessions')}</h2>
        <Field label={t('security.idle')} hint={t('security.blankNone')}>{() => num(s.sessionIdleTimeoutMinutes, (n) => setS({ ...s, sessionIdleTimeoutMinutes: n }))}</Field>
        <Field label={t('security.absolute')} hint={t('security.blankNone')}>{() => num(s.sessionAbsoluteLifetimeHours, (n) => setS({ ...s, sessionAbsoluteLifetimeHours: n }))}</Field>
      </Card>
      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('security.ip')}</h2>
        <Field label={t('security.ipList')} hint={t('security.ipHint')}>{(id) => <Textarea id={id} rows={4} value={ips} onChange={(e) => setIps(e.target.value)} />}</Field>
      </Card>
      <div><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{t('save')}</Button></div>
    </>
  );
}

function Sso() {
  const t = useTranslations('access');
  const providers = useData<Provider[]>('/sso/providers');
  const roles = useData<Role[]>('/roles');
  const [f, setF] = useState({ kind: 'oidc', name: '', domains: '', issuerUrl: '', clientId: '', clientSecret: '', entryPoint: '', issuer: '', idpCert: '', metadataXml: '', roleId: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const importMeta = useAction(async () => {
    const r = await api.post<{ data: { entryPoint: string; issuer: string; idpCert: string } }>('/sso/providers/import-saml-metadata', { metadataXml: f.metadataXml });
    setF((x) => ({ ...x, ...r.data }));
  });
  const create = useAction(() => api.post('/sso/providers', {
    kind: f.kind, name: f.name, domains: f.domains.split(/[\s,]+/).filter(Boolean), defaultRoleId: f.roleId || null,
    config: f.kind === 'oidc' ? { issuerUrl: f.issuerUrl, clientId: f.clientId, clientSecret: f.clientSecret } : { entryPoint: f.entryPoint, issuer: f.issuer, idpCert: f.idpCert },
  }), () => setF((x) => ({ ...x, name: '', domains: '', clientSecret: '' })));
  const toggle = useAction((a: { id: string; enabled: boolean }) => api.patch(`/sso/providers/${a.id}`, { enabled: a.enabled }));
  const remove = useAction((id: string) => api.delete(`/sso/providers/${id}`));
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">{t('sso.title')}</h2>
      {(providers.data ?? []).map((p) => (
        <div key={p.id} className="flex items-center gap-2">
          <span className="flex-1">{p.name} <span className="text-sm text-fg-muted">{p.kind.toUpperCase()} · {p.domains.join(', ')}</span></span>
          <Switch checked={p.enabled} onCheckedChange={(v) => toggle.mutate({ id: p.id, enabled: v })} aria-label={t('sso.enabled')} />
          <Button size="sm" variant="ghost" onClick={() => remove.mutate(p.id)}>{t('sso.remove')}</Button>
        </div>
      ))}
      <Field label={t('sso.kind')}>{(id) => <Select id={id} value={f.kind} options={[{ value: 'oidc', label: 'OpenID Connect' }, { value: 'saml', label: 'SAML 2.0' }]} onValueChange={(v) => setF({ ...f, kind: v })} />}</Field>
      <Field label={t('sso.name')}>{(id) => <Input id={id} value={f.name} onChange={set('name')} />}</Field>
      <Field label={t('sso.domains')} hint={t('sso.domainsHint')}>{(id) => <Input id={id} value={f.domains} onChange={set('domains')} />}</Field>
      <Field label={t('sso.defaultRole')}>{(id) => <Select id={id} value={f.roleId} placeholder={t('roles.none')} options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))} onValueChange={(v) => setF({ ...f, roleId: v })} />}</Field>
      {f.kind === 'oidc' ? (
        <>
          <Field label={t('sso.issuerUrl')}>{(id) => <Input id={id} value={f.issuerUrl} onChange={set('issuerUrl')} />}</Field>
          <Field label={t('sso.clientId')}>{(id) => <Input id={id} value={f.clientId} onChange={set('clientId')} />}</Field>
          <Field label={t('sso.clientSecret')}>{(id) => <Input id={id} type="password" value={f.clientSecret} onChange={set('clientSecret')} />}</Field>
        </>
      ) : (
        <>
          <Field label={t('sso.metadata')}>{(id) => <Textarea id={id} rows={4} value={f.metadataXml} onChange={set('metadataXml')} />}</Field>
          <div><Button variant="secondary" disabled={!f.metadataXml} onClick={() => importMeta.mutate()}>{t('sso.import')}</Button></div>
          <Field label={t('sso.entryPoint')}>{(id) => <Input id={id} value={f.entryPoint} onChange={set('entryPoint')} />}</Field>
          <Field label={t('sso.entityId')}>{(id) => <Input id={id} value={f.issuer} onChange={set('issuer')} />}</Field>
          <Field label={t('sso.cert')}>{(id) => <Textarea id={id} rows={3} value={f.idpCert} onChange={set('idpCert')} />}</Field>
        </>
      )}
      <div><Button variant="primary" disabled={!f.name} loading={create.isPending} onClick={() => create.mutate()}>{t('sso.add')}</Button></div>
    </Card>
  );
}

function Domains() {
  const t = useTranslations('access');
  const list = useData<Domain[]>('/approved-domains');
  const roles = useData<Role[]>('/roles');
  const [domain, setDomain] = useState('');
  const [roleId, setRoleId] = useState('');
  const [codes, setCodes] = useState<Record<string, string>>({});
  const add = useAction(() => api.post('/approved-domains', { domain, defaultRoleId: roleId || roles.data?.[0]?.id }), () => { setDomain(''); notify.info(t('domains.sent')); });
  const verify = useAction((a: { id: string; token: string }) => api.post(`/approved-domains/${a.id}/verify`, { token: a.token }));
  const remove = useAction((id: string) => api.delete(`/approved-domains/${id}`));
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">{t('domains.title')}</h2>
      {(list.data ?? []).map((d) => (
        <div key={d.id} className="flex items-center gap-2">
          <span className="flex-1">{d.domain}</span>
          {d.verified ? <span className="text-sm text-fg-muted">{t('domains.verified')}</span> : (
            <>
              <Input className="w-40" placeholder={t('domains.code')} value={codes[d.id] ?? ''} onChange={(e) => setCodes({ ...codes, [d.id]: e.target.value })} />
              <Button size="sm" onClick={() => verify.mutate({ id: d.id, token: codes[d.id] ?? '' })}>{t('domains.verify')}</Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => remove.mutate(d.id)}>{t('sso.remove')}</Button>
        </div>
      ))}
      <div className="flex items-end gap-2">
        <Field label={t('domains.domain')} className="flex-1">{(id) => <Input id={id} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" />}</Field>
        <Select className="w-40" value={roleId || roles.data?.[0]?.id || ''} options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))} onValueChange={setRoleId} />
        <Button variant="primary" disabled={!domain} onClick={() => add.mutate()}>{t('domains.add')}</Button>
      </div>
    </Card>
  );
}

export function SecurityPage() {
  const t = useTranslations('access');
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('security.title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('security.title')}</h1>
      <SettingsCard />
      <Domains />
      <Sso />
    </div>
  );
}
