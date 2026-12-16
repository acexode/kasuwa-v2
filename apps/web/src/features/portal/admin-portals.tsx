'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { Button, cn, CheckIcon, Dialog, OpenIcon, PlusIcon, Select, Skeleton, Switch, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { Pill } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { ghostBtn, jadeBtn, MiniTag, outlineBtn, PickCard, SplitBody } from '@/features/settings/layouts-portals/lp-ui';
import { Labelled, LabelledSelect, selectCls, YouInput } from '@/features/settings/you-ui';
import { useAdminAction, useAdminList } from './admin-hooks';
import { ACCENTS } from './portal-client';
import { Callbacks, SsoDialog, type Sso } from './sso-dialog';

type Features = { tickets?: boolean; help?: boolean; community?: boolean; assistant?: boolean; invoices?: boolean; contact?: boolean; callback?: boolean; chat?: boolean };
type Portal = {
  id: string; kind: 'customer' | 'partner' | 'bpo'; name: string; slug: string; status: string; branding: { accent?: string; title?: string; welcome?: string; logoUrl?: string | null };
  customDomain: string | null; domainStatus: string; domainVerification?: { recordName: string; recordType: string; recordValue: string };
  authSettings: { password?: boolean; emailOtp?: boolean; otpAfterPassword?: boolean; sso?: Sso };
  settings: Record<string, unknown> & { features?: Features };
};
type PortalUser = { id: string; email: string; name: string; status: string; roleKey: string; lastLoginAt: string | null };
type Role = { id: string; key: string; label: string; permissions: string[]; isSystem: boolean };
type Option = { id: string; name: unknown; [k: string]: unknown };

/** Radix Select refuses an empty item value, so "no accent" travels as this sentinel. */
const DEFAULT_ACCENT = '_default';
const KINDS = ['customer', 'partner', 'bpo'] as const;
const personName = (n: unknown) => (n && typeof n === 'object' ? `${(n as { firstName?: string }).firstName ?? ''} ${(n as { lastName?: string }).lastName ?? ''}`.trim() : String(n ?? ''));
const address = (p: Portal) => p.customDomain ?? `/portal/${getTenant()}/${p.slug}`;
const accentVar = (a?: string) => `var(--k-tag-${a && (ACCENTS as readonly string[]).includes(a) ? a : 'teal'}-fg)`;

/** The portal's coloured initial: the accent token behind a white letter. */
function Disc({ portal, size = 32 }: { portal: Pick<Portal, 'name' | 'branding'>; size?: 28 | 32 }) {
  return (
    <span aria-hidden style={{ background: accentVar(portal.branding.accent) }} className={cn('flex flex-none items-center justify-center font-bold text-white', size === 28 ? 'size-7 rounded-[6px] text-[13px]' : 'size-8 rounded-[10px] text-[14px]')}>
      {(portal.branding.title || portal.name).slice(0, 1).toUpperCase()}
    </span>
  );
}

function StatusDot({ status }: { status: string }) {
  const t = useTranslations('settingsLayouts.portals');
  const live = status === 'active';
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[13px] font-semibold', live ? 'text-jade-text' : 'text-slate')}>
      <span aria-hidden className={cn('size-2 rounded-full', live ? 'bg-jade' : 'bg-text-disabled')} />{live ? t('live') : t('disabled')}
    </span>
  );
}

function PortalCard({ portal, selected, onSelect }: { portal: Portal; selected: boolean; onSelect: () => void }) {
  const t = useTranslations('settingsLayouts.portals');
  const users = useAdminList<PortalUser[]>('portals', `/portals/${portal.id}/users`);
  const f = portal.settings.features ?? {};
  const tags = portal.kind === 'customer'
    ? [f.tickets !== false && t('tag.tickets'), f.help !== false && t('tag.help'), f.community !== false && t('tag.community')]
    : portal.kind === 'partner' ? [t('tag.deals'), t('tag.leads'), t('tag.mdf'), t('tag.assets')] : [t('tag.client')];
  return (
    <PickCard selected={selected} onSelect={onSelect} label={portal.name}>
      <span className="flex items-center gap-2.5">
        <Disc portal={portal} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14px] font-semibold">{portal.name}</span>
          <span className="truncate font-mono text-[12px] text-slate">{address(portal)}</span>
        </span>
        <StatusDot status={portal.status} />
      </span>
      <span className="text-[12px] tabular-nums text-slate">{users.data ? t(`people.${portal.kind}`, { n: users.data.length }) : ' '}</span>
      <span className="flex flex-wrap gap-1">{tags.filter(Boolean).map((x) => <MiniTag key={String(x)}>{x}</MiniTag>)}</span>
    </PickCard>
  );
}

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
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <Labelled label={t('email')}>{(id) => <YouInput id={id} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Labelled>
        <Labelled label={t('name')}>{(id) => <YouInput id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Labelled>
        <Labelled label={t(`link.${portal.kind}`)}>{() => <Select className={selectCls} value={form.link} onValueChange={(v) => setForm({ ...form, link: v })} options={linkOptions ?? []} placeholder={t('choose')} />}</Labelled>
        <Labelled label={t('role')}>{() => <Select className={selectCls} value={form.roleKey} onValueChange={(v) => setForm({ ...form, roleKey: v })} options={(roles.data ?? []).map((r) => ({ value: r.key, label: r.label }))} placeholder={t('defaultRole')} />}</Labelled>
      </div>
      <div><Button variant="primary" loading={invite.isPending} disabled={!form.email || !form.link} onClick={() => invite.mutate(undefined)}>{t('invite')}</Button></div>
      {users.isLoading ? <Skeleton className="h-16" /> : !users.data?.length ? <p className="m-0 text-[13px] text-slate">{t('empty')}</p> : (
        <ul className="m-0 flex list-none flex-col p-0">
          {users.data.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-2 border-t border-divider py-2.5 first:border-t-0">
              <span className="text-[14px] font-medium">{u.name || u.email}</span><span className="text-[13px] text-slate">{u.email}</span><MiniTag>{u.roleKey}</MiniTag>
              <Pill tone={u.status === 'active' ? 'jade' : u.status === 'invited' ? 'champagne' : 'neutral'}>{t(`status.${u.status}`)}</Pill>
              <span className="ml-auto flex gap-1">
                {u.status === 'invited' && <button type="button" className={ghostBtn} onClick={() => resend.mutate(u.id)}>{t('resend')}</button>}
                {u.status === 'active' && <button type="button" className={ghostBtn} onClick={() => update.mutate({ id: u.id, status: 'disabled' })}>{t('disable')}</button>}
                {u.status === 'disabled' && <button type="button" className={ghostBtn} onClick={() => update.mutate({ id: u.id, status: 'active' })}>{t('enable')}</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RolesList({ portal }: { portal: Portal }) {
  const t = useTranslations('portal.admin.roles');
  const roles = useAdminList<Role[]>('portals', `/portals/${portal.id}/roles`);
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {roles.data?.map((r) => (
        <li key={r.id} className="flex flex-col gap-1 border-t border-divider py-2.5 first:border-t-0">
          <span className="flex items-center gap-2"><span className="text-[14px] font-medium">{r.label}</span><MiniTag>{r.key}</MiniTag>{r.isSystem && <Pill tone="neutral">{t('builtIn')}</Pill>}</span>
          <span className="text-[13px] text-slate">{r.permissions.join(', ')}</span>
        </li>
      ))}
    </ul>
  );
}

/** A switch row in the design's two-column grid: bold label, one line of help, the switch on the right. */
function Feature({ title, hint, checked, onChange, off }: { title: string; hint?: ReactNode; checked: boolean; onChange?: (v: boolean) => void; off?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[14px] font-medium">{title}</span>
        {hint ? <span className="text-[13px] leading-normal text-slate">{hint}</span> : null}
      </span>
      <Switch checked={checked && !off} disabled={off} onCheckedChange={onChange} aria-label={title} />
    </div>
  );
}

/** A sign-in method as a tick card: jade ring and tint when on. */
function MethodCard({ title, hint, on, disabled, onToggle }: { title: string; hint: string; on: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      className={cn('flex min-w-0 flex-1 flex-col gap-1 rounded-nav border-0 p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60', on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}
    >
      <span className="flex items-center gap-2 text-[14px] font-semibold">
        <span className={cn('flex size-[18px] flex-none items-center justify-center rounded-[6px]', on ? 'bg-jade text-white' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}>{on ? <CheckIcon size={12} strokeWidth={3} aria-hidden /> : null}</span>
        {title}
      </span>
      <span className="text-[12px] text-slate">{hint}</span>
    </button>
  );
}

function PortalEditor({ portal }: { portal: Portal }) {
  const t = useTranslations('settingsLayouts.portals');
  const baseline = useMemo(() => ({
    name: portal.name, title: portal.branding.title ?? '', welcome: portal.branding.welcome ?? '', logoUrl: portal.branding.logoUrl ?? '', accent: portal.branding.accent ?? '',
    password: portal.authSettings.password !== false, emailOtp: portal.authSettings.emailOtp !== false, otpAfterPassword: !!portal.authSettings.otpAfterPassword,
    tickets: portal.settings.features?.tickets !== false, help: portal.settings.features?.help !== false, community: portal.settings.features?.community !== false,
    assistant: portal.settings.features?.assistant !== false, invoices: portal.settings.features?.invoices === true, contact: portal.settings.features?.contact === true, callback: portal.settings.features?.callback === true, chat: portal.settings.features?.chat === true,
  }), [portal]);
  const [d, setD] = useState(baseline);
  const [host, setHost] = useState(portal.customDomain ?? '');
  const dirty = JSON.stringify(d) !== JSON.stringify(baseline);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD({ ...d, [k]: v });
  const [ssoOpen, setSsoOpen] = useState(false);
  const noMethod = !d.password && !d.emailOtp && !portal.authSettings.sso;

  const save = useAdminAction('portals', () => api.patch(`/portals/${portal.id}`, {
    name: d.name.trim() || portal.name,
    branding: { title: d.title || undefined, welcome: d.welcome || undefined, logoUrl: d.logoUrl || undefined, accent: d.accent || undefined },
    authSettings: { password: d.password, emailOtp: d.emailOtp, otpAfterPassword: d.otpAfterPassword },
    settings: { ...portal.settings, features: { tickets: d.tickets, help: d.help, community: d.community, assistant: d.assistant, invoices: d.invoices, contact: d.contact, callback: d.callback, chat: d.chat } },
  }), { success: t('saved') });
  const setDomain = useAdminAction('portals', () => api.put(`/portals/${portal.id}/domain`, { host: host || null }));
  const verify = useAdminAction('portals', () => api.post(`/portals/${portal.id}/domain/verify`), { success: t('verified') });
  const status = useAdminAction('portals', () => api.patch(`/portals/${portal.id}`, { status: portal.status === 'active' ? 'disabled' : 'active' }));
  const preview = { name: d.title || d.name, branding: { ...portal.branding, accent: d.accent || undefined, title: d.title || undefined } };
  const who = t(`who.${portal.kind}`);
  const changed = Object.keys(d).filter((k) => (d as Record<string, unknown>)[k] !== (baseline as Record<string, unknown>)[k]);
  const summary = changed.length === 1 ? t(`field.${changed[0]}`) : t('changeCount', { n: changed.length });
  const open = typeof window === 'undefined' ? '#' : portal.customDomain ? `https://${portal.customDomain}` : `${window.location.origin}/portal/${getTenant()}/${portal.slug}`;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <div className="flex items-center gap-3">
        <h2 className="m-0 flex flex-1 items-center gap-2.5 text-[24px] font-semibold tracking-[-0.02em]">{portal.name}<Pill tone={portal.status === 'active' ? 'jade' : 'neutral'}>{portal.status === 'active' ? t('live') : t('disabled')}</Pill></h2>
        <a className={cn(outlineBtn, 'no-underline')} href={open} target="_blank" rel="noreferrer"><OpenIcon size={14} aria-hidden />{t('openPortal')}</a>
      </div>
      <SettingsCard>
        <SettingsBlock title={t('look')} description={t('lookHelp')}>
          <div className="flex flex-col overflow-hidden rounded-[12px] shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex h-14 items-center gap-2.5 px-4 text-[14px] font-semibold text-white" style={{ background: accentVar(d.accent) }}>
              <span className="flex size-7 items-center justify-center rounded-[6px] bg-white/20">{preview.name.slice(0, 1).toUpperCase()}</span>{preview.name}
            </div>
            <div className="grid grid-cols-3 gap-2 bg-surface-sunken p-4 max-sm:grid-cols-1">
              {(portal.kind === 'customer' ? [d.tickets && t('card.tickets'), d.help && t('card.help'), d.community && t('card.community')] : portal.kind === 'partner' ? [t('tag.deals'), t('tag.leads'), t('tag.assets')] : [t('tag.client')]).filter(Boolean).map((c) => (
                <span key={String(c)} className="flex flex-col gap-1 rounded-[8px] bg-surface p-3 shadow-[0_0_0_1px_var(--k-ring)]"><b className="text-[13px]">{c}</b></span>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <Labelled label={t('name')}>{(id) => <YouInput id={id} value={d.name} onChange={(e) => set('name', e.target.value)} />}</Labelled>
            <Labelled label={t('titleField')} hint={t('titleHint')}>{(id) => <YouInput id={id} value={d.title} onChange={(e) => set('title', e.target.value)} />}</Labelled>
            <Labelled label={t('address')} hint={portal.customDomain ? t(`domainStatus.${portal.domainStatus}`) : t('addressDefault')}>
              {(id) => <YouInput id={id} value={host} placeholder={address({ ...portal, customDomain: null })} onChange={(e) => setHost(e.target.value)} className="!font-mono" />}
            </Labelled>
            <LabelledSelect label={t('accent')} value={d.accent || DEFAULT_ACCENT} options={[{ value: DEFAULT_ACCENT, label: t('defaultAccent') }, ...ACCENTS.map((a) => ({ value: a, label: t(`accents.${a}`) }))]} onValueChange={(v) => set('accent', v === DEFAULT_ACCENT ? '' : v)} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={outlineBtn} disabled={setDomain.isPending || host === (portal.customDomain ?? '')} onClick={() => setDomain.mutate(undefined)}>{t('setDomain')}</button>
            {portal.customDomain && portal.domainStatus !== 'verified' ? <button type="button" className={outlineBtn} onClick={() => verify.mutate(undefined)}>{t('verifyDomain')}</button> : null}
          </div>
          {portal.domainVerification ? <p className="m-0 text-[13px] text-slate">{t('addTxt', { name: portal.domainVerification.recordName, value: portal.domainVerification.recordValue })}</p> : null}
          <Labelled label={t('welcome')}>{(id) => <Textarea id={id} rows={2} value={d.welcome} onChange={(e) => set('welcome', e.target.value)} />}</Labelled>
          <Labelled label={t('logo')} hint={t('logoHint')}>{(id) => <YouInput id={id} value={d.logoUrl} onChange={(e) => set('logoUrl', e.target.value)} />}</Labelled>
        </SettingsBlock>
        <SettingsBlock title={t('canDo', { who })}>
          <div className="grid grid-cols-2 gap-x-8 gap-y-3 max-sm:grid-cols-1">
            {portal.kind === 'customer' ? <Feature title={t('can.tickets')} checked={d.tickets} onChange={(v) => set('tickets', v)} /> : null}
            <Feature title={t('can.help')} hint={t('can.helpHint')} checked={d.help} onChange={(v) => set('help', v)} />
            <Feature title={t('can.community')} checked={d.community} onChange={(v) => set('community', v)} />
            {portal.kind === 'customer' ? (
              <>
                <Feature title={t('can.assistant')} hint={t('can.assistantHint')} checked={d.assistant} onChange={(v) => set('assistant', v)} />
                <Feature title={t('can.invoices')} hint={t('can.invoicesHint')} checked={d.invoices} onChange={(v) => set('invoices', v)} />
                <Feature title={t('can.contact')} checked={d.contact} onChange={(v) => set('contact', v)} />
                <Feature title={t('can.callback')} hint={t('can.callbackHint')} checked={d.callback} onChange={(v) => set('callback', v)} />
                <Feature title={t('can.chat')} hint={t('can.chatHint')} checked={d.chat} onChange={(v) => set('chat', v)} />
              </>
            ) : null}
          </div>
        </SettingsBlock>
        <SettingsBlock title={t('signIn')} description={t(`signInHelp.${portal.kind}`)}>
          <div className="flex gap-2 max-sm:flex-col">
            <MethodCard title={t('method.emailOtp')} hint={t('method.emailOtpHint')} on={d.emailOtp} onToggle={() => set('emailOtp', !d.emailOtp)} />
            <MethodCard title={t('method.password')} hint={t('method.passwordHint')} on={d.password} onToggle={() => set('password', !d.password)} />
            <MethodCard title={t('method.sso')} hint={portal.authSettings.sso ? t('sso.on', { name: portal.authSettings.sso.label || portal.authSettings.sso.issuer || '' }) : t('sso.off')} on={!!portal.authSettings.sso} onToggle={() => setSsoOpen(true)} />
          </div>
          {noMethod ? <p role="alert" className="m-0 text-[12px] text-status-critical-text">{t('keepOne')}</p> : null}
          <Feature title={t('otpAfterPassword')} checked={d.otpAfterPassword && d.password} off={!d.password} onChange={(v) => set('otpAfterPassword', v)} />
        </SettingsBlock>
        {portal.kind === 'customer' && portal.settings.features?.callback === true ? <SettingsBlock title={t('callbacks.title')} description={t('callbacks.help')}><Callbacks portalId={portal.id} /></SettingsBlock> : null}
        <SettingsBlock title={t('peopleBlock')} description={t('peopleBlockHelp')}><Users portal={portal} /></SettingsBlock>
        <SettingsBlock title={t('rolesBlock')} description={t('rolesBlockHelp')}><RolesList portal={portal} /></SettingsBlock>
        <SettingsBlock title={t('statusTitle')} description={t('statusHelp')} danger={portal.status === 'active'}>
          <div><Button variant={portal.status === 'active' ? 'danger' : 'primary'} loading={status.isPending} onClick={() => status.mutate(undefined)}>{portal.status === 'active' ? t('disablePortal') : t('enablePortal')}</Button></div>
        </SettingsBlock>
      </SettingsCard>
      <SsoDialog portal={portal} open={ssoOpen} onOpenChange={setSsoOpen} />
      <SaveBar dirty={dirty && !noMethod} saving={save.isPending} summary={summary} onSave={() => save.mutate(undefined)} onDiscard={() => setD(baseline)} />
    </div>
  );
}

// Same rule as the API: 3-40 chars of a-z, 0-9 and dashes, not starting or ending with a dash.
const SLUG_OK = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const cleanSlug = (v: string) => v.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 40);

/** Settings > Portals: the branded sites customers and partners sign in to, one editor per portal. */
export function PortalsAdminPage() {
  const t = useTranslations('settingsLayouts.portals');
  const tk = useTranslations('portal.admin');
  const portals = useAdminList<Portal[]>('portals', '/portals');
  const [selected, setSelected] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<{ kind: string; name: string; slug: string }>({ kind: 'customer', name: '', slug: '' });
  const create = useAdminAction('portals', () => api.post<{ data: Portal }>('/portals', form), { success: tk('created'), onDone: (r) => { setSelected(r.data.id); setForm({ kind: 'customer', name: '', slug: '' }); setOpen(false); } });
  const current = portals.data?.find((p) => p.id === selected) ?? portals.data?.[0];
  const newBtn = <button type="button" className={ghostBtn} onClick={() => setOpen(true)}><PlusIcon size={16} aria-hidden />{t('newPortal')}</button>;

  return (
    <SettingsPage
      title={t('title')}
      description={t('description')}
      wide
      actions={<button type="button" className={jadeBtn} onClick={() => setOpen(true)}><PlusIcon size={16} aria-hidden />{t('newPortal')}</button>}
    >
      {portals.isLoading ? <Skeleton className="h-64 w-full" /> : !portals.data?.length ? (
        <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]"><p className="m-0 text-[14px] text-slate">{tk('empty')}</p>{newBtn}</div>
      ) : (
        <SplitBody list={<>{portals.data.map((p) => <PortalCard key={p.id} portal={p} selected={p.id === current?.id} onSelect={() => setSelected(p.id)} />)}<div className="self-center">{newBtn}</div></>}>
          {current ? <PortalEditor key={`${current.id}:${JSON.stringify([current.branding, current.authSettings, current.settings, current.name])}`} portal={current} /> : null}
        </SplitBody>
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('newPortal')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.isPending} disabled={!form.name || !SLUG_OK.test(form.slug)} onClick={() => create.mutate(undefined)}>{tk('create')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <LabelledSelect label={tk('kind')} value={form.kind} options={KINDS.map((k) => ({ value: k, label: tk(`kinds.${k}`) }))} onValueChange={(v) => setForm({ ...form, kind: v })} />
          <Labelled label={tk('name')}>{(id) => <YouInput id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Labelled>
          <Labelled label={tk('slug')} hint={tk('slugHint')}>{(id) => <YouInput id={id} value={form.slug} onChange={(e) => setForm({ ...form, slug: cleanSlug(e.target.value) })} />}</Labelled>
        </div>
      </Dialog>
    </SettingsPage>
  );
}
