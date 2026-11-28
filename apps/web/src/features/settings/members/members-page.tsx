'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Dialog, DropdownMenu, EmailIcon, Field, Input, MoreIcon, Select, Switch, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { startImpersonation } from '@/lib/impersonation';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { SettingsPage } from '../chrome';
import { useAction, useData, type Member, type Role } from '../security/use-s1';

type Invitation = { id: string; email: string; roleId: string; status: string; expiresAt: string };

export function MembersPage() {
  const t = useTranslations('access');
  const confirm = useConfirm();
  const qc = useQueryClient();
  const router = useRouter();
  const { state, refreshMe } = useAuth();
  const myMemberId = state.status === 'authenticated' ? state.me.memberships.find((m) => m.slug === getTenant())?.memberId : undefined;
  const [impTarget, setImpTarget] = useState<Member | null>(null);
  const [impReason, setImpReason] = useState('');
  const [impMinutes, setImpMinutes] = useState('30');
  const [impBusy, setImpBusy] = useState(false);
  const members = useData<Member[]>('/members/admin');
  const roles = useData<Role[]>('/roles');
  const invites = useData<Invitation[]>('/invitations');
  const [open, setOpen] = useState(false);
  const [roleId, setRoleId] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.id, label: r.label }));
  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.label ?? '';
  const chosenRole = roleId || roleOptions[0]?.value || '';
  const [search, setSearch] = useState('');
  const shown = (members.data ?? []).filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  const pending = (invites.data ?? []).filter((i) => i.status === 'pending' || i.status === 'expired');

  const setRole = useAction((a: { id: string; roleId: string }) => api.patch(`/members/${a.id}/role`, { roleId: a.roleId }));
  const act = useAction((a: { id: string; op: 'deactivate' | 'reactivate' | 'remove' | 'reset-2fa' }) =>
    a.op === 'remove' ? api.delete(`/members/${a.id}`) : api.post(`/members/${a.id}/${a.op}`));
  const resend = useAction((id: string) => api.post(`/invitations/${id}/resend`));
  const revoke = useAction((id: string) => api.delete(`/invitations/${id}`));
  const publicLink = useAction(async (enabled: boolean) => {
    const r = await api.put<{ data: { token: string | null } }>('/invitations/public-link', { enabled, roleId: chosenRole });
    setLink(r.data.token ? `${window.location.origin}/join/${r.data.token}` : null);
  });

  const [tab, setTab] = useState<'members' | 'invites' | 'suspended'>('members');
  const [emails, setEmails] = useState<string[]>([]);
  const [draftEmail, setDraftEmail] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const isEmail = (x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x);
  const active = (members.data ?? []).filter((m) => m.status === 'active');
  const suspended = (members.data ?? []).filter((m) => m.status !== 'active');
  const list = (tab === 'suspended' ? suspended : active).filter((m) => (!roleFilter || m.roleIds.includes(roleFilter)) && `${m.name} ${m.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  const addEmails = (raw: string) => {
    const found = raw.split(/[\s,;]+/).map((x) => x.trim()).filter(isEmail);
    if (found.length) setEmails((cur) => [...new Set([...cur, ...found])]);
    setDraftEmail('');
  };
  const sendInvites = useAction(async () => {
    const all = [...new Set([...emails, ...(isEmail(draftEmail.trim()) ? [draftEmail.trim()] : [])])];
    for (const e of all) await api.post('/invitations', { email: e, roleId: chosenRole });
  }, () => { setOpen(false); setEmails([]); setDraftEmail(''); notify.success(t('members.invited')); });
  const count = emails.length + (isEmail(draftEmail.trim()) ? 1 : 0);
  const initials = (n: string) => n.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const th = 'text-xs font-medium tracking-[0.06em] text-slate';
  const cols = 'grid-cols-[36px_minmax(0,1.6fr)_minmax(0,1fr)_150px_32px] max-md:grid-cols-[36px_minmax(0,1fr)_32px]';

  return (
    <SettingsPage
      wide
      title={t('members.title')}
      description={t('members.summary', { people: active.length, invites: pending.length })}
      actions={
        <Button variant="primary" onClick={() => setOpen(true)} className="!h-10 !rounded-control !pl-4 !pr-3.5">
          {t('members.invite')}
          <span aria-hidden className="font-mono text-[11px] font-medium text-fg-on-primary/70">C</span>
        </Button>
      }
      tabs={
        <div role="tablist" className="flex gap-[22px] border-b border-divider">
          {(['members', 'invites', 'suspended'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`inline-flex h-10 items-center gap-1.5 text-sm whitespace-nowrap ${tab === k ? 'font-semibold text-fg shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong'}`}
            >
              {t(`members.tabs.${k}`)}
              <span className="font-normal tabular-nums text-slate">{k === 'members' ? active.length : k === 'invites' ? pending.length : suspended.length}</span>
            </button>
          ))}
        </div>
      }
    >
      {tab !== 'invites' && (
        <div className="-mt-1 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={t('members.roleFilter')}
              className="!h-[30px] !w-auto !rounded-menu !bg-surface !px-2.5 !text-[13.5px]"
              value={roleFilter || '__any__'}
              onValueChange={(v) => setRoleFilter(v === '__any__' ? '' : v)}
              options={[{ value: '__any__', label: t('members.roleAny') }, ...roleOptions]}
            />
            <span className="flex-1" />
            <Input aria-label={t('members.search')} placeholder={t('members.search')} className="!h-8 !w-60 !rounded-menu" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div role="grid" className="border-t border-ring">
            <div role="row" className={`grid ${cols} h-9 items-center gap-2.5 border-b border-ring bg-field pl-4 pr-3`}>
              <span /><span className={th}>{t('members.col.name')}</span><span className={`${th} max-md:hidden`}>{t('members.col.role')}</span><span className={`${th} max-md:hidden`}>{t('members.col.status')}</span><span />
            </div>
            {list.map((m) => (
              <div key={m.id} role="row" className={`grid ${cols} min-h-[52px] items-center gap-2.5 border-b border-divider pl-4 pr-3 text-[13.5px]`}>
                <span className="inline-flex size-7 items-center justify-center rounded-full bg-seg-track text-[10px] font-bold text-slate-strong">{initials(m.name || m.email)}</span>
                <span className="flex min-w-0 flex-col">
                  <Link href={`/${getTenant() ?? ''}/settings/members/${m.id}`} className="truncate text-sm font-medium text-fg no-underline hover:underline">{m.name || m.email}</Link>
                  <span className="truncate text-[12.5px] text-slate">{m.email}</span>
                </span>
                <span className="max-md:hidden">
                  <Select className="!h-[26px] !w-40 !rounded-tag !px-1.5 !text-[12.5px] !font-semibold" aria-label={t('members.roleOf', { name: m.name || m.email })} value={m.roleIds[0] ?? ''} options={roleOptions} onValueChange={(v) => setRole.mutate({ id: m.id, roleId: v })} />
                </span>
                <span className="max-md:hidden">
                  <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full bg-divider px-2 text-[12.5px]">
                    <span className={`size-1.5 rounded-full ${m.status === 'active' ? 'bg-jade-glow' : 'bg-status-critical'}`} />
                    {m.status === 'active' ? t('members.status.active') : t('members.status.suspended')}
                  </span>
                </span>
                <DropdownMenu
                  align="end"
                  trigger={<Button variant="ghost" size="sm" aria-label={t('members.actions')} className="!size-7 !px-0"><MoreIcon size={16} /></Button>}
                  items={[
                    m.status === 'active'
                      ? { label: t('members.deactivate'), onSelect: () => act.mutate({ id: m.id, op: 'deactivate' }) }
                      : { label: t('members.reactivate'), onSelect: () => act.mutate({ id: m.id, op: 'reactivate' }) },
                    ...(m.status === 'active' && m.id !== myMemberId ? [{ label: t('members.impersonate'), onSelect: () => { setImpReason(''); setImpTarget(m); } }] : []),
                    { label: t('members.reset2fa'), onSelect: () => act.mutate({ id: m.id, op: 'reset-2fa' }) },
                    { label: t('members.remove'), onSelect: async () => { if (await confirm({ title: t('members.removeConfirm', { name: m.name || m.email }), danger: true })) act.mutate({ id: m.id, op: 'remove' }); } },
                  ]}
                />
              </div>
            ))}
            {list.length === 0 && <div className="p-4 text-sm text-slate">{t('members.none')}</div>}
          </div>
        </div>
      )}

      {tab === 'invites' && (
        <div role="grid" className="-mt-1 border-t border-ring">
          <h2 className="sr-only">{t('members.pending')}</h2>
          {pending.map((i) => (
            <div key={i.id} role="row" className="grid min-h-[52px] grid-cols-[36px_minmax(0,1.6fr)_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-divider pl-4 pr-3 text-[13.5px]">
              <span aria-hidden className="inline-flex size-7 items-center justify-center rounded-full text-slate shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]"><EmailIcon size={13} /></span>
              <span className="truncate text-sm font-medium">{i.email}</span>
              <span><Tag>{roleName(i.roleId)}</Tag></span>
              <span className="flex items-center gap-2 text-slate">
                {i.status === 'expired' ? t('members.status.expired') : t('members.status.invited')}
                <Button size="sm" variant="ghost" className="!text-jade-text" onClick={() => resend.mutate(i.id)}>{t('members.resend')}</Button>
                <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>{t('members.revoke')}</Button>
              </span>
            </div>
          ))}
          {pending.length === 0 && <div className="p-4 text-sm text-slate">{t('members.noPending')}</div>}
        </div>
      )}

      <div className="flex flex-col gap-2 pt-2">
        <Switch label={t('members.publicLink')} checked={!!link} onCheckedChange={(v) => publicLink.mutate(v)} />
        {link && <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />}
      </div>

      <Dialog open={!!impTarget} onOpenChange={(o) => { if (!o) setImpTarget(null); }} title={t('members.impersonateTitle', { name: impTarget?.name || impTarget?.email || '' })}
        footer={<Button variant="primary" loading={impBusy} disabled={impReason.trim().length < 5} onClick={async () => {
          if (!impTarget) return;
          setImpBusy(true);
          try {
            await startImpersonation({ targetMemberId: impTarget.id, targetName: impTarget.name || impTarget.email, reason: impReason.trim(), minutes: Number(impMinutes) || 30 }, qc, refreshMe);
            setImpTarget(null);
            router.push(`/${getTenant() ?? ''}`);
          } catch (e) { notify.error(e); } finally { setImpBusy(false); }
        }}>{t('members.impersonateStart')}</Button>}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{t('members.impersonateHelp')}</p>
          <Field label={t('members.impersonateReason')}>{(id) => <Input id={id} value={impReason} onChange={(e) => setImpReason(e.target.value)} />}</Field>
          <Field label={t('members.impersonateMinutes')}>{(id) => <Input id={id} type="number" min={1} max={60} value={impMinutes} onChange={(e) => setImpMinutes(e.target.value)} />}</Field>
        </div>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen} title={t('members.inviteTitle')} size="lg"
        footer={<Button variant="primary" loading={sendInvites.isPending} onClick={() => sendInvites.mutate()} disabled={count === 0}>{t('members.sendInvite', { count })}</Button>}>
        <div className="flex flex-col gap-4">
          <Field label={t('members.email')} hint={t('members.emailHint')}>
            {(id) => (
              <div className="flex flex-wrap items-center gap-1.5 rounded-menu bg-surface p-1.5 shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
                {emails.map((e) => <Tag key={e} onRemove={() => setEmails((c) => c.filter((x) => x !== e))} removeLabel={t('members.removeEmail', { email: e })} className="!h-[26px] !text-[13px]">{e}</Tag>)}
                <input
                  id={id}
                  type="email"
                  value={draftEmail}
                  placeholder={emails.length ? '' : t('members.emailPlaceholder')}
                  onChange={(e) => (/[\s,;]$/.test(e.target.value) ? addEmails(e.target.value) : setDraftEmail(e.target.value))}
                  onPaste={(e) => { const text = e.clipboardData.getData('text'); if (/[\s,;]/.test(text.trim())) { e.preventDefault(); addEmails(text); } }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && draftEmail.trim()) { e.preventDefault(); addEmails(draftEmail); } }}
                  className="min-w-40 flex-1 bg-transparent px-1.5 py-1 text-sm outline-none"
                />
              </div>
            )}
          </Field>
          <Field label={t('members.role')}>{(id) => <Select id={id} value={chosenRole} options={roleOptions} onValueChange={setRoleId} />}</Field>
        </div>
      </Dialog>
    </SettingsPage>
  );
}
