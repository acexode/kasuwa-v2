'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Button, Card, EmptyState, Field, Input, Select, Skeleton, Switch, Tabs, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useAdminAction, useAdminList } from './admin-hooks';
import { ACCENTS } from './portal-client';

type Portal = {
  id: string; kind: 'customer' | 'partner' | 'bpo'; name: string; slug: string; status: string; branding: { accent?: string; title?: string; welcome?: string; logoUrl?: string | null };
  customDomain: string | null; domainStatus: string; domainVerification?: { recordName: string; recordType: string; recordValue: string };
  authSettings: { password?: boolean; emailOtp?: boolean; otpAfterPassword?: boolean };
};
type PortalUser = { id: string; email: string; name: string; status: string; roleKey: string; lastLoginAt: string | null };
type Role = { id: string; key: string; label: string; permissions: string[]; isSystem: boolean };
type Option = { id: string; name: unknown; [k: string]: unknown };

const personName = (n: unknown) => (n && typeof n === 'object' ? `${(n as { firstName?: string }).firstName ?? ''} ${(n as { lastName?: string }).lastName ?? ''}`.trim() : String(n ?? ''));

function Users({ portal }: { portal: Portal }) {
  const t = useTranslations('portal.admin.users');
  const users = useAdminList<PortalUser[]>('portals', `/portals/${portal.id}/users`);
  const roles = useAdminList<Role[]>('portals', `/portals/${portal.id}/roles`);
  const people = useAdminList<Option[]>('lookups', '/records/person?limit=100', portal.kind === 'customer');
  const partners = useAdminList<Option[]>('lookups', '/records/partner?limit=100', portal.kind === 'partner');
  const programmes = useAdminList<Option[]>('lookups', '/programmes', portal.kind === 'bpo');
  const [form, setForm] = useState({ email: '', name: '', roleKey: '', link: '' });
  const invite = useAdminAction('portals', () => {
    const body: Record<string, unknown> = { email: form.email, name: form.name || undefined, roleKey: form.roleKey || undefined };
    if (portal.kind === 'customer') body.personId = form.link;
    if (portal.kind === 'partner') body.partnerId = form.link;
    if (portal.kind === 'bpo') body.programmeIds = [form.link];
    return api.post(`/portals/${portal.id}/users`, body);
  }, { success: t('invited'), onDone: () => setForm({ email: '', name: '', roleKey: '', link: '' }) });
  const update = useAdminAction('portals', (v: { id: string; status: string }) => api.patch(`/portals/${portal.id}/users/${v.id}`, { status: v.status }));
  const resend = useAdminAction('portals', (id: string) => api.post(`/portals/${portal.id}/users/${id}/resend`), { success: t('resent') });
  const linkOptions = portal.kind === 'customer' ? people.data?.map((p) => ({ value: p.id, label: personName(p.name) })) : portal.kind === 'partner' ? partners.data?.map((p) => ({ value: p.id, label: String(p.name) })) : programmes.data?.map((p) => ({ value: p.id, label: String(p.name) }));
  return (
    <div className="flex flex-col gap-3">
      <Card className="grid gap-3 sm:grid-cols-2">
        <Field label={t('email')}>{(id) => <Input id={id} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
        <Field label={t('name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label={t(`link.${portal.kind}`)}>{() => <Select value={form.link} onValueChange={(v) => setForm({ ...form, link: v })} options={linkOptions ?? []} placeholder={t('choose')} />}</Field>
        <Field label={t('role')}>{() => <Select value={form.roleKey} onValueChange={(v) => setForm({ ...form, roleKey: v })} options={(roles.data ?? []).map((r) => ({ value: r.key, label: r.label }))} placeholder={t('defaultRole')} />}</Field>
        <div className="sm:col-span-2"><Button variant="primary" loading={invite.isPending} disabled={!form.email || !form.link} onClick={() => invite.mutate(undefined)}>{t('invite')}</Button></div>
      </Card>
      {users.isLoading ? <Skeleton className="h-24" /> : !users.data?.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col gap-2">
          {users.data.map((u) => (
            <li key={u.id}>
              <Card className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{u.name || u.email}</span><span className="text-fg-muted">{u.email}</span><Tag>{u.roleKey}</Tag>
                <Badge>{t(`status.${u.status}`)}</Badge>
                <span className="ml-auto flex gap-2">
                  {u.status === 'invited' && <Button size="sm" variant="secondary" onClick={() => resend.mutate(u.id)}>{t('resend')}</Button>}
                  {u.status === 'active' && <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: u.id, status: 'disabled' })}>{t('disable')}</Button>}
                  {u.status === 'disabled' && <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: u.id, status: 'active' })}>{t('enable')}</Button>}
                </span>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Branding({ portal }: { portal: Portal }) {
  const t = useTranslations('portal.admin.branding');
  const [b, setB] = useState({ title: portal.branding.title ?? '', welcome: portal.branding.welcome ?? '', logoUrl: portal.branding.logoUrl ?? '', accent: portal.branding.accent ?? '' });
  const [auth, setAuth] = useState(portal.authSettings);
  const [host, setHost] = useState(portal.customDomain ?? '');
  const save = useAdminAction('portals', () => api.patch(`/portals/${portal.id}`, { branding: { title: b.title || undefined, welcome: b.welcome || undefined, logoUrl: b.logoUrl || undefined, accent: b.accent || undefined }, authSettings: auth }), { success: t('saved') });
  const setDomain = useAdminAction('portals', () => api.put(`/portals/${portal.id}/domain`, { host: host || null }));
  const verify = useAdminAction('portals', () => api.post(`/portals/${portal.id}/domain/verify`), { success: t('verified') });
  const status = useAdminAction('portals', () => api.patch(`/portals/${portal.id}`, { status: portal.status === 'active' ? 'disabled' : 'active' }));
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="flex flex-col gap-3">
        <Field label={t('title')}>{(id) => <Input id={id} value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} />}</Field>
        <Field label={t('welcome')}>{(id) => <Textarea id={id} rows={2} value={b.welcome} onChange={(e) => setB({ ...b, welcome: e.target.value })} />}</Field>
        <Field label={t('logo')} hint={t('logoHint')}>{(id) => <Input id={id} value={b.logoUrl} onChange={(e) => setB({ ...b, logoUrl: e.target.value })} />}</Field>
        <Field label={t('accent')}>{() => <Select value={b.accent} onValueChange={(v) => setB({ ...b, accent: v })} options={ACCENTS.map((a) => ({ value: a, label: t(`accents.${a}`) }))} placeholder={t('defaultAccent')} />}</Field>
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</Button>
      </Card>
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('signIn')}</h3>
        <label className="flex items-center gap-2"><Switch checked={auth.password !== false} onCheckedChange={(v) => setAuth({ ...auth, password: v })} />{t('password')}</label>
        <label className="flex items-center gap-2"><Switch checked={auth.emailOtp !== false} onCheckedChange={(v) => setAuth({ ...auth, emailOtp: v })} />{t('emailOtp')}</label>
        <label className="flex items-center gap-2"><Switch checked={!!auth.otpAfterPassword} onCheckedChange={(v) => setAuth({ ...auth, otpAfterPassword: v })} />{t('otpAfterPassword')}</label>
        <h3 className="mt-2 font-medium">{t('domain')}</h3>
        <Field label={t('host')} hint={t('hostHint')}>{(id) => <Input id={id} value={host} placeholder="support.example.com" onChange={(e) => setHost(e.target.value)} />}</Field>
        <div className="flex gap-2"><Button variant="secondary" onClick={() => setDomain.mutate(undefined)}>{t('setDomain')}</Button>{portal.customDomain && portal.domainStatus !== 'verified' && <Button variant="secondary" onClick={() => verify.mutate(undefined)}>{t('verifyDomain')}</Button>}</div>
        {portal.domainVerification && <p className="text-sm text-fg-muted">{t('addTxt', { name: portal.domainVerification.recordName, value: portal.domainVerification.recordValue })}</p>}
        {portal.customDomain && <Tag color={portal.domainStatus === 'verified' ? 'green' : 'orange'}>{t(`domainStatus.${portal.domainStatus}`)}</Tag>}
        <Button variant={portal.status === 'active' ? 'danger' : 'primary'} onClick={() => status.mutate(undefined)}>{portal.status === 'active' ? t('disablePortal') : t('enablePortal')}</Button>
      </Card>
    </div>
  );
}

function Roles({ portal }: { portal: Portal }) {
  const t = useTranslations('portal.admin.roles');
  const roles = useAdminList<Role[]>('portals', `/portals/${portal.id}/roles`);
  return (
    <ul className="flex flex-col gap-2">
      {roles.data?.map((r) => <li key={r.id}><Card><div className="flex items-center gap-2"><span className="font-medium">{r.label}</span><Tag>{r.key}</Tag>{r.isSystem && <Badge>{t('builtIn')}</Badge>}</div><p className="mt-1 text-sm text-fg-muted">{r.permissions.join(', ')}</p></Card></li>)}
    </ul>
  );
}

export function PortalsAdminPage() {
  const t = useTranslations('portal.admin');
  const portals = useAdminList<Portal[]>('portals', '/portals');
  const [selected, setSelected] = useState<string>('');
  const [form, setForm] = useState({ kind: 'customer', name: '', slug: '' });
  const create = useAdminAction('portals', () => api.post<{ data: Portal }>('/portals', form), { success: t('created'), onDone: (r) => { setSelected(r.data.id); setForm({ kind: 'customer', name: '', slug: '' }); } });
  const current = portals.data?.find((p) => p.id === selected) ?? portals.data?.[0];
  const url = (p: Portal) => `/portal/${typeof window === 'undefined' ? '' : window.location.pathname.split('/')[1]}/${p.slug}`;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="grid gap-3 sm:grid-cols-4">
        <Field label={t('kind')}>{() => <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v })} options={['customer', 'partner', 'bpo'].map((k) => ({ value: k, label: t(`kinds.${k}`) }))} />}</Field>
        <Field label={t('name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label={t('slug')} hint={t('slugHint')}>{(id) => <Input id={id} value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} />}</Field>
        <div className="flex items-end"><Button variant="primary" loading={create.isPending} disabled={!form.name || form.slug.length < 3} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      </Card>
      {portals.isLoading ? <Skeleton className="h-40" /> : !portals.data?.length ? <EmptyState title={t('empty')} /> : (
        <>
          <div className="flex flex-wrap gap-2">{portals.data.map((p) => <Button key={p.id} variant={p.id === current?.id ? 'primary' : 'secondary'} onClick={() => setSelected(p.id)}>{p.name} <Tag className="ml-2">{t(`kinds.${p.kind}`)}</Tag></Button>)}</div>
          {current && (
            <>
              <p className="text-sm text-fg-muted">{t('address')}: <code>{url(current)}</code></p>
              <Tabs key={current.id} items={[
                { value: 'users', label: t('tabs.users'), content: <Users portal={current} /> },
                { value: 'branding', label: t('tabs.branding'), content: <Branding portal={current} /> },
                { value: 'roles', label: t('tabs.roles'), content: <Roles portal={current} /> },
              ]} />
            </>
          )}
        </>
      )}
    </div>
  );
}
