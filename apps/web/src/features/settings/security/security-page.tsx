'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Button, CheckIcon, DropdownMenu, Field, Input, Select, Sheet, Textarea, WarningIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { Meter, Pill, Seg, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { auditPhrase } from '../home/settings-home';
import { AsideCard, Labelled, ToggleRow, YouInput, selectCls } from '../you-ui';
import { AddChip, RowBox, TokenChip, dateLabel, moreBtnCls, MoreGlyph } from '../ws-ui';
import { useAction, useData, type Member, type Role } from './use-s1';
import { LockedSignInsBlock } from './locked-sign-ins';
import { useSettingsFlags } from '../nav/use-flags';

type Policy = { minLength: number; requireUpper: boolean; requireLower: boolean; requireDigit: boolean; requireSymbol: boolean; historyCount: number; expiryDays: number | null };
export type Settings = {
  require2fa: boolean; sessionIdleTimeoutMinutes: number | null; sessionAbsoluteLifetimeHours: number | null; passwordPolicy: Policy;
  ipAllowlist: string[]; ipBypassMemberIds: string[]; impersonationEnabled: boolean; ssoRequired: boolean;
};
type Provider = { id: string; kind: 'saml' | 'oidc'; name: string; domains: string[]; enabled: boolean };
type Domain = { id: string; domain: string; verified: boolean };
type AuditEvent = { id: string; type: string; createdAt?: string; actor: { name?: string } };

const MIN_LENGTHS = [8, 10, 12, 16];
const IDLE = [30, 60, 120, 480]; // minutes
const LIFETIME = [24, 168, 720]; // hours
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const isDomain = (v: string): boolean => DOMAIN.test(v.trim());
export const isHttpsUrl = (v: string): boolean => { try { const u = new URL(v.trim()); return u.protocol === 'https:' && !!u.hostname.includes('.'); } catch { return false; } };

/** Real addresses only: IPv4 octets 0-255 with a /0-32 prefix, IPv6 needs a colon and a /0-128 prefix. */
export function isValidIpEntry(v: string): boolean {
  const [addr, prefix, ...rest] = v.split('/');
  if (rest.length || !addr) return false;
  if (prefix !== undefined && !/^\d{1,3}$/.test(prefix)) return false;
  if (/^[\d.]+$/.test(addr)) {
    const o = addr.split('.');
    return o.length === 4 && o.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255) && (prefix === undefined || Number(prefix) <= 32);
  }
  return /^[0-9a-f:]+$/i.test(addr) && addr.includes(':') && !/:::/.test(addr) && (addr.match(/::/g) ?? []).length <= 1 && addr.split(':').length <= 8 && addr.split(':').every((g) => g.length <= 4) && (prefix === undefined || Number(prefix) <= 128);
}

/** Settings the page writes. Anything the backend stores that the page has no control for is left alone by the PATCH. */
const body = (s: Settings) => {
  const p = s.passwordPolicy;
  return {
    require2fa: s.require2fa, ssoRequired: s.ssoRequired, impersonationEnabled: s.impersonationEnabled,
    sessionIdleTimeoutMinutes: s.sessionIdleTimeoutMinutes, sessionAbsoluteLifetimeHours: s.sessionAbsoluteLifetimeHours,
    passwordMinLength: p.minLength, passwordRequireUpper: p.requireUpper, passwordRequireLower: p.requireLower, passwordRequireDigit: p.requireDigit,
    passwordRequireSymbol: p.requireSymbol, passwordHistoryCount: p.historyCount, passwordExpiryDays: p.expiryDays, ipAllowlist: s.ipAllowlist,
  };
};

/** The provider form (OIDC or SAML) in a side sheet; adding saves straight away, as it did before the redesign. */
function ProviderSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('access');
  const roles = useData<Role[]>('/roles');
  const [f, setF] = useState({ kind: 'oidc', name: '', domains: '', issuerUrl: '', clientId: '', clientSecret: '', entryPoint: '', issuer: '', idpCert: '', metadataXml: '', roleId: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const domainList = f.domains.split(/[\s,]+/).filter(Boolean);
  const domainsBad = domainList.some((d) => !isDomain(d));
  const issuerBad = f.kind === 'oidc' && f.issuerUrl !== '' && !isHttpsUrl(f.issuerUrl);
  const entryBad = f.kind === 'saml' && f.entryPoint !== '' && !isHttpsUrl(f.entryPoint);
  const ssoReady = !!f.name.trim() && !domainsBad && (f.kind === 'oidc' ? isHttpsUrl(f.issuerUrl) && !!f.clientId.trim() && !!f.clientSecret : isHttpsUrl(f.entryPoint) && !!f.issuer.trim() && !!f.idpCert.trim());
  const importMeta = useAction(async () => {
    const r = await api.post<{ data: { entryPoint: string; issuer: string; idpCert: string } }>('/sso/providers/import-saml-metadata', { metadataXml: f.metadataXml });
    setF((x) => ({ ...x, ...r.data }));
  });
  const create = useAction(() => api.post('/sso/providers', {
    kind: f.kind, name: f.name, domains: f.domains.split(/[\s,]+/).filter(Boolean), defaultRoleId: f.roleId || null,
    config: f.kind === 'oidc' ? { issuerUrl: f.issuerUrl, clientId: f.clientId, clientSecret: f.clientSecret } : { entryPoint: f.entryPoint, issuer: f.issuer, idpCert: f.idpCert },
  }), () => { setF((x) => ({ ...x, name: '', domains: '', clientSecret: '' })); onClose(); });
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }} title={t('sso.title')}
      footer={<Button variant="primary" disabled={!ssoReady} loading={create.isPending} onClick={() => create.mutate()}>{t('sso.add')}</Button>}>
      <div className="flex flex-col gap-3">
        <Field label={t('sso.kind')}>{(id) => <Select id={id} value={f.kind} options={[{ value: 'oidc', label: 'OpenID Connect' }, { value: 'saml', label: 'SAML 2.0' }]} onValueChange={(v) => setF({ ...f, kind: v })} />}</Field>
        <Field label={t('sso.name')}>{(id) => <Input id={id} value={f.name} onChange={set('name')} />}</Field>
        <Field label={t('sso.domains')} hint={t('sso.domainsHint')} error={domainsBad ? t('sso.domainsInvalid') : undefined}>{(id) => <Input id={id} value={f.domains} onChange={set('domains')} />}</Field>
        <Field label={t('sso.defaultRole')}>{(id) => <Select id={id} value={f.roleId} placeholder={t('roles.none')} options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))} onValueChange={(v) => setF({ ...f, roleId: v })} />}</Field>
        {f.kind === 'oidc' ? (
          <>
            <Field label={t('sso.issuerUrl')} error={issuerBad ? t('sso.urlInvalid') : undefined}>{(id) => <Input id={id} value={f.issuerUrl} onChange={set('issuerUrl')} />}</Field>
            <Field label={t('sso.clientId')}>{(id) => <Input id={id} value={f.clientId} onChange={set('clientId')} />}</Field>
            <Field label={t('sso.clientSecret')}>{(id) => <Input id={id} type="password" value={f.clientSecret} onChange={set('clientSecret')} />}</Field>
          </>
        ) : (
          <>
            <Field label={t('sso.metadata')}>{(id) => <Textarea id={id} rows={4} value={f.metadataXml} onChange={set('metadataXml')} />}</Field>
            <div><Button variant="secondary" disabled={!f.metadataXml} onClick={() => importMeta.mutate()}>{t('sso.import')}</Button></div>
            <Field label={t('sso.entryPoint')} error={entryBad ? t('sso.urlInvalid') : undefined}>{(id) => <Input id={id} value={f.entryPoint} onChange={set('entryPoint')} />}</Field>
            <Field label={t('sso.entityId')}>{(id) => <Input id={id} value={f.issuer} onChange={set('issuer')} />}</Field>
            <Field label={t('sso.cert')}>{(id) => <Textarea id={id} rows={3} value={f.idpCert} onChange={set('idpCert')} />}</Field>
          </>
        )}
      </div>
    </Sheet>
  );
}

function SsoBlock() {
  const t = useTranslations('w20b');
  const ta = useTranslations('access');
  const providers = useData<Provider[]>('/sso/providers');
  const [open, setOpen] = useState(false);
  const toggle = useAction((a: { id: string; enabled: boolean }) => api.patch(`/sso/providers/${a.id}`, { enabled: a.enabled }));
  const remove = useAction((id: string) => api.delete(`/sso/providers/${id}`));
  const confirm = useConfirm();
  const list = providers.data ?? [];
  return (
    <SettingsBlock title={t('security.sso')} description={t('security.ssoHelp')}>
      <div className="flex flex-col gap-2">
        {list.map((p) => (
          <RowBox key={p.id}>
            <span aria-hidden className="flex size-9 flex-none items-center justify-center rounded-menu bg-ink text-[14px] font-bold text-surface">{(p.name[0] ?? '?').toUpperCase()}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-semibold">{p.name}</span>
              <span className="truncate text-[12px] text-slate">{p.kind.toUpperCase()}{p.domains.length ? ` · ${p.domains.join(', ')}` : ''}</span>
            </span>
            <Pill tone={p.enabled ? 'jade' : 'neutral'}>{p.enabled ? t('security.connected') : t('security.off')}</Pill>
            <DropdownMenu align="end" trigger={<button type="button" aria-label={t('security.providerActions', { name: p.name })} className={moreBtnCls}><MoreGlyph /></button>}
              items={[{ label: p.enabled ? t('security.turnOff') : t('security.turnOn'), onSelect: () => toggle.mutate({ id: p.id, enabled: !p.enabled }) }, { label: ta('sso.remove'), danger: true, onSelect: async () => { if (await confirm({ title: t('security.removeConfirm', { name: p.name }), confirmLabel: ta('sso.remove'), danger: true })) remove.mutate(p.id); } }]} />
          </RowBox>
        ))}
        {list.length === 0 && <p className="m-0 text-[13px] text-slate">{t('security.noProviders')}</p>}
      </div>
      <p className="m-0 text-[13px] text-slate">
        {t('security.ssoOther')}{' '}
        <button type="button" onClick={() => setOpen(true)} className="font-semibold text-jade-link hover:underline">{t('security.ssoCustom')}</button>
      </p>
      <ProviderSheet open={open} onClose={() => setOpen(false)} />
    </SettingsBlock>
  );
}

function DomainsBlock() {
  const t = useTranslations('w20b');
  const ta = useTranslations('access');
  const list = useData<Domain[]>('/approved-domains');
  const roles = useData<Role[]>('/roles');
  const [adding, setAdding] = useState(false);
  const [domain, setDomain] = useState('');
  const [roleId, setRoleId] = useState('');
  const [codes, setCodes] = useState<Record<string, string>>({});
  const role = roleId || roles.data?.find((r) => r.isDefault)?.id || roles.data?.[0]?.id || '';
  const domainBad = domain.trim() !== '' && !isDomain(domain);
  const add = useAction(() => api.post('/approved-domains', { domain: domain.trim().toLowerCase(), defaultRoleId: role }), () => { setDomain(''); setAdding(false); notify.info(ta('domains.sent')); });
  const verify = useAction((a: { id: string; token: string }) => api.post(`/approved-domains/${a.id}/verify`, { token: a.token }));
  const remove = useAction((id: string) => api.delete(`/approved-domains/${id}`));
  const confirm = useConfirm();
  return (
    <SettingsBlock title={t('security.domains')} description={t('security.domainsHelp')}>
      <div className="flex flex-col gap-2">
        {(list.data ?? []).map((d) => (
          <RowBox key={d.id}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-semibold">{d.domain}</span>
              <span className="text-[12px] text-slate">{d.verified ? t('security.domainJoin') : t('security.domainVerifyHelp')}</span>
            </span>
            {d.verified ? <Pill tone="jade">{ta('domains.verified')}</Pill> : (
              <>
                <Input className="!h-8 !w-32" aria-label={ta('domains.code')} placeholder={ta('domains.code')} value={codes[d.id] ?? ''} onChange={(e) => setCodes({ ...codes, [d.id]: e.target.value })} />
                <button type="button" className={relBtn} onClick={() => verify.mutate({ id: d.id, token: codes[d.id] ?? '' })}>{ta('domains.verify')}</button>
              </>
            )}
            <DropdownMenu align="end" trigger={<button type="button" aria-label={t('security.providerActions', { name: d.domain })} className={moreBtnCls}><MoreGlyph /></button>}
              items={[{ label: ta('sso.remove'), danger: true, onSelect: async () => { if (await confirm({ title: t('security.removeConfirm', { name: d.domain }), confirmLabel: ta('sso.remove'), danger: true })) remove.mutate(d.id); } }]} />
          </RowBox>
        ))}
      </div>
      {adding ? (
        <div className="flex flex-wrap items-end gap-2">
          <Labelled label={ta('domains.domain')} className="min-w-44 flex-1" hint={ta('domains.hint')} error={domainBad ? ta('domains.invalid') : undefined}>{(id) => <YouInput id={id} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" />}</Labelled>
          <Labelled label={t('security.joinAs')} className="w-44">{(id) => <Select id={id} className={selectCls} value={role} options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))} onValueChange={setRoleId} />}</Labelled>
          <button type="button" className={relPrimary} disabled={!isDomain(domain) || !role} onClick={() => add.mutate()}>{ta('domains.add')}</button>
        </div>
      ) : (
        <div className="flex justify-center"><AddChip onClick={() => setAdding(true)}>{t('security.addDomain')}</AddChip></div>
      )}
    </SettingsBlock>
  );
}

export function SecurityPage() {
  const t = useTranslations('w20b');
  const ts = useTranslations('wsettings');
  const locale = useLocale();
  const q = useData<Settings>('/security/settings');
  const flags = useSettingsFlags();
  const members = useData<(Member & { twoFactor?: boolean })[]>('/members/admin');
  const audit = useQuery({
    queryKey: qk(getTenant(), 'w20b', 'security-audit'),
    retry: false,
    queryFn: async () => (await api.get<{ data: AuditEvent[] }>('/audit/events?limit=3&category=security')).data,
  });
  const [saved, setSaved] = useState<Settings | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  const [addingIp, setAddingIp] = useState(false);
  const [ip, setIp] = useState('');
  useEffect(() => { if (q.data) { setSaved(q.data); setS(q.data); } }, [q.data]);
  const save = useAction(() => (s ? api.patch('/security/settings', body(s)) : Promise.resolve()), () => notify.success(ts('saved')));
  if (!s || !saved) return <SettingsPage title={t('security.title')}><div /></SettingsPage>;

  const p = s.passwordPolicy;
  const setP = (patch: Partial<Policy>) => setS({ ...s, passwordPolicy: { ...p, ...patch } });
  const dirty = JSON.stringify(body(s)) !== JSON.stringify(body(saved));
  const active = (members.data ?? []).filter((m) => m.status === 'active');
  const withTwoFa = active.filter((m) => m.twoFactor).length;
  const without = active.length - withTwoFa;
  const pct = active.length ? Math.round((withTwoFa / active.length) * 100) : 0;

  // What this save would change for people, worded from the unsaved settings.
  const o = saved.passwordPolicy;
  const changes: { key: string; text: string; warn?: boolean }[] = [];
  if (s.require2fa !== saved.require2fa) changes.push(s.require2fa ? { key: 'tfa', text: t('security.changes.tfaOn', { count: without }), warn: without > 0 } : { key: 'tfa', text: t('security.changes.tfaOff') });
  if (s.ssoRequired !== saved.ssoRequired) changes.push({ key: 'sso', text: s.ssoRequired ? t('security.changes.ssoOn') : t('security.changes.ssoOff'), warn: s.ssoRequired });
  if (p.minLength !== o.minLength) changes.push({ key: 'len', text: t('security.changes.length', { n: p.minLength }) });
  if (p.expiryDays !== o.expiryDays) changes.push({ key: 'exp', text: p.expiryDays ? t('security.changes.expiryOn', { n: p.expiryDays }) : t('security.changes.expiryOff') });
  if (s.sessionIdleTimeoutMinutes !== saved.sessionIdleTimeoutMinutes || s.sessionAbsoluteLifetimeHours !== saved.sessionAbsoluteLifetimeHours) changes.push({ key: 'ses', text: t('security.changes.sessions') });
  if (JSON.stringify(s.ipAllowlist) !== JSON.stringify(saved.ipAllowlist)) changes.push({ key: 'ip', text: s.ipAllowlist.length ? t('security.changes.ipOn') : t('security.changes.ipOff'), warn: s.ipAllowlist.length > 0 });
  const summary = changes.length ? changes.map((c) => c.text).slice(0, 1)[0] : undefined;

  const idleOptions = [...new Set([...IDLE, ...(s.sessionIdleTimeoutMinutes ? [s.sessionIdleTimeoutMinutes] : [])])].sort((a, b) => a - b);
  const lifeOptions = [...new Set([...LIFETIME, ...(s.sessionAbsoluteLifetimeHours ? [s.sessionAbsoluteLifetimeHours] : [])])].sort((a, b) => a - b);
  const idleLabel = (m: number) => (m % 60 === 0 ? t('security.hours', { n: m / 60 }) : t('security.minutes', { n: m }));
  const lifeLabel = (h: number) => (h % 24 === 0 ? t('security.days', { n: h / 24 }) : t('security.hours', { n: h }));
  const lengths = MIN_LENGTHS.includes(p.minLength) ? MIN_LENGTHS : [...MIN_LENGTHS, p.minLength].sort((a, b) => a - b);
  const addIp = () => {
    const v = ip.trim();
    if (!isValidIpEntry(v) || s.ipAllowlist.includes(v)) return;
    setS({ ...s, ipAllowlist: [...s.ipAllowlist, v] }); setIp(''); setAddingIp(false);
  };

  return (
    <SettingsPage
      wide
      title={t('security.title')}
      description={t('security.description')}
      aside={
        <>
          <AsideCard title={t('security.changesTitle')}>
            {changes.length ? (
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {changes.map((c) => (
                  <li key={c.key} className="flex items-start gap-2.5 text-[13px] leading-normal">
                    <span className={`mt-0.5 flex-none ${c.warn ? 'text-champagne-text' : 'text-jade-text'}`}>{c.warn ? <WarningIcon size={14} aria-hidden /> : <CheckIcon size={14} aria-hidden />}</span>
                    <span>{c.text}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="m-0 text-[13px] text-slate">{t('security.changesNone')}</p>}
          </AsideCard>
          <AsideCard title={t('security.recent')}>
            {audit.data?.length ? audit.data.map((e) => (
              <div key={e.id} className="flex flex-col text-[13px] leading-normal">
                <span><b className="font-semibold">{e.actor.name ?? t('security.system')}</b> <span title={e.type}>{auditPhrase(e.type)}</span></span>
                <span className="text-slate">{dateLabel(e.createdAt, locale)}</span>
              </div>
            )) : <p className="m-0 text-[13px] text-slate">{t('security.recentNone')}</p>}
          </AsideCard>
        </>
      }
    >
      <section className="flex flex-col gap-3 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className="m-0 text-[16px] font-semibold">{t('security.health')}</h2>
            <p className="m-0 text-[13px] text-slate">{t('security.healthBody', { n: withTwoFa, total: active.length })}</p>
          </div>
        </div>
        <div className="flex items-baseline justify-between text-[14px]"><span className="font-medium">{t('security.twoFaOn')}</span><span><b className="font-semibold tabular-nums">{withTwoFa}</b> <span className="text-slate">{t('security.ofMembers', { total: active.length })}</span></span></div>
        <div role="progressbar" aria-label={t('security.twoFaOn')} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><Meter pct={pct} tone="bg-jade" height={6} /></div>
      </section>

      <SettingsCard>
        <SettingsBlock title={t('security.rules')} description={t('security.rulesHelp')}>
          <ToggleRow title={t('security.require2fa')} hint={t('security.require2faHint', { count: without })} checked={s.require2fa} onChange={(v) => setS({ ...s, require2fa: v })} />
          <ToggleRow title={t('security.ssoOnly')} hint={t('security.ssoOnlyHint')} checked={s.ssoRequired} onChange={(v) => setS({ ...s, ssoRequired: v })} />
          <ToggleRow title={t('security.support')} hint={t('security.supportHint')} checked={s.impersonationEnabled} onChange={(v) => setS({ ...s, impersonationEnabled: v })} />
        </SettingsBlock>

        <SsoBlock />
        <DomainsBlock />

        <SettingsBlock title={t('security.passwords')} description={t('security.passwordsHelp')}>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">{t('security.minLength')}</span>
            <Seg className="self-start" size={32} label={t('security.minLength')} value={String(p.minLength)} options={lengths.map((n) => ({ value: String(n), label: String(n) }))} onChange={(v) => setP({ minLength: Number(v) })} />
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 max-md:grid-cols-1">
            <ToggleRow title={t('security.mixedCase')} checked={p.requireUpper && p.requireLower} onChange={(v) => setP({ requireUpper: v, requireLower: v })} />
            <ToggleRow title={t('security.reuse', { n: p.historyCount || 5 })} checked={p.historyCount > 0} onChange={(v) => setP({ historyCount: v ? 5 : 0 })} />
            <ToggleRow title={t('security.numberSymbol')} checked={p.requireDigit && p.requireSymbol} onChange={(v) => setP({ requireDigit: v, requireSymbol: v })} />
            <ToggleRow title={t('security.expiry', { n: p.expiryDays ?? 90 })} checked={p.expiryDays !== null} onChange={(v) => setP({ expiryDays: v ? 90 : null })} />
          </div>
        </SettingsBlock>

        <SettingsBlock title={t('security.sessions')} description={t('security.sessionsHelp')}>
          <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
            <Labelled label={t('security.idle')}>
              {(id) => <Select id={id} className={selectCls} value={s.sessionIdleTimeoutMinutes ? String(s.sessionIdleTimeoutMinutes) : 'never'} options={[...idleOptions.map((m) => ({ value: String(m), label: idleLabel(m) })), { value: 'never', label: t('security.never') }]} onValueChange={(v) => setS({ ...s, sessionIdleTimeoutMinutes: v === 'never' ? null : Number(v) })} />}
            </Labelled>
            <Labelled label={t('security.again')}>
              {(id) => <Select id={id} className={selectCls} value={s.sessionAbsoluteLifetimeHours ? String(s.sessionAbsoluteLifetimeHours) : 'never'} options={[...lifeOptions.map((h) => ({ value: String(h), label: lifeLabel(h) })), { value: 'never', label: t('security.never') }]} onValueChange={(v) => setS({ ...s, sessionAbsoluteLifetimeHours: v === 'never' ? null : Number(v) })} />}
            </Labelled>
          </div>
          <p className="m-0 text-[12px] text-slate">{t('security.liveCalls')}</p>
        </SettingsBlock>

        <SettingsBlock title={t('security.networks')} description={t('security.networksHelp')}>
          <div className="flex flex-wrap items-center gap-2">
            {s.ipAllowlist.map((a) => <TokenChip key={a} onRemove={() => setS({ ...s, ipAllowlist: s.ipAllowlist.filter((x) => x !== a) })} removeLabel={t('security.removeAddress', { address: a })}>{a}</TokenChip>)}
            {!addingIp && <AddChip onClick={() => setAddingIp(true)}>{t('security.addAddress')}</AddChip>}
          </div>
          {addingIp && (
            <div className="flex items-center gap-2">
              <input autoFocus aria-label={t('security.addAddress')} value={ip} placeholder="102.89.34.0/24" onChange={(e) => setIp(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addIp(); }} className="h-10 w-full min-w-0 rounded-nav bg-surface px-3 font-mono text-[13px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:shadow-[inset_0_0_0_2px_var(--k-focus)]" />
              <button type="button" className={relPrimary} disabled={!isValidIpEntry(ip.trim()) || s.ipAllowlist.includes(ip.trim())} onClick={addIp}>{t('general.add')}</button>
            </div>
          )}
          {addingIp && ip.trim() !== '' && !isValidIpEntry(ip.trim()) && <p role="alert" className="m-0 text-[12px] text-danger">{t('security.addressInvalid')}</p>}
          <p className="m-0 text-[12px] text-slate">{t('security.networksHint')}</p>
        </SettingsBlock>

        <LockedSignInsBlock canUnlock={flags === null || flags.has('SECURITY')} />
      </SettingsCard>

      <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate()} onDiscard={() => setS(saved)} summary={summary} />
    </SettingsPage>
  );
}
