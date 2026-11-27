'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar, Badge, Button, Card, Dialog, DropdownMenu, Field, Input, Select, Switch } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { startImpersonation } from '@/lib/impersonation';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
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
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.id, label: r.label }));
  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.label ?? '';
  const chosenRole = roleId || roleOptions[0]?.value || '';
  const [search, setSearch] = useState('');
  const shown = (members.data ?? []).filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  const pending = (invites.data ?? []).filter((i) => i.status === 'pending' || i.status === 'expired');

  const invite = useAction(() => api.post('/invitations', { email, roleId: chosenRole }), () => { setOpen(false); setEmail(''); notify.success(t('members.invited')); });
  const setRole = useAction((a: { id: string; roleId: string }) => api.patch(`/members/${a.id}/role`, { roleId: a.roleId }));
  const act = useAction((a: { id: string; op: 'deactivate' | 'reactivate' | 'remove' | 'reset-2fa' }) =>
    a.op === 'remove' ? api.delete(`/members/${a.id}`) : api.post(`/members/${a.id}/${a.op}`));
  const resend = useAction((id: string) => api.post(`/invitations/${id}/resend`));
  const revoke = useAction((id: string) => api.delete(`/invitations/${id}`));
  const publicLink = useAction(async (enabled: boolean) => {
    const r = await api.put<{ data: { token: string | null } }>('/invitations/public-link', { enabled, roleId: chosenRole });
    setLink(r.data.token ? `${window.location.origin}/join/${r.data.token}` : null);
  });

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('members.title')}</span></BreadcrumbSlot>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('members.title')}</h1>
        <Button variant="primary" onClick={() => setOpen(true)}>{t('members.invite')}</Button>
      </div>
      <Input aria-label={t('members.search')} placeholder={t('members.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      <Card className="divide-y divide-border p-0">
        {shown.map((m) => (
          <div key={m.id} className="flex items-center gap-3 p-3">
            <Avatar name={m.name || m.email} size="sm" />
            <div className="min-w-0 flex-1">
              <Link href={`/${getTenant() ?? ''}/settings/members/${m.id}`} className="block truncate font-medium hover:underline">{m.name || m.email}</Link>
              <div className="truncate text-sm text-fg-muted">{m.email}</div>
            </div>
            {m.status !== 'active' && <Badge tone="danger">{m.status}</Badge>}
            <Select className="w-40" value={m.roleIds[0] ?? ''} options={roleOptions} onValueChange={(v) => setRole.mutate({ id: m.id, roleId: v })} />
            <DropdownMenu
              trigger={<Button variant="ghost" size="sm">{t('members.actions')}</Button>}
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
      </Card>

      <h2 className="text-lg font-semibold">{t('members.pending')}</h2>
      <Card className="divide-y divide-border p-0">
        {pending.map((i) => (
          <div key={i.id} className="flex items-center gap-3 p-3">
            <div className="flex-1">{i.email} <span className="text-sm text-fg-muted">· {roleName(i.roleId)}</span></div>
            <Badge>{i.status}</Badge>
            <Button size="sm" variant="secondary" onClick={() => resend.mutate(i.id)}>{t('members.resend')}</Button>
            <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>{t('members.revoke')}</Button>
          </div>
        ))}
        {pending.length === 0 && <div className="p-3 text-fg-muted">{t('members.noPending')}</div>}
      </Card>

      <Card className="flex flex-col gap-2">
        <Switch label={t('members.publicLink')} checked={!!link} onCheckedChange={(v) => publicLink.mutate(v)} />
        {link && <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />}
      </Card>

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

      <Dialog open={open} onOpenChange={setOpen} title={t('members.invite')}
        footer={<Button variant="primary" loading={invite.isPending} onClick={() => invite.mutate()} disabled={!email}>{t('members.sendInvite')}</Button>}>
        <div className="flex flex-col gap-3">
          <Field label={t('members.email')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Field label={t('members.role')}>{(id) => <Select id={id} value={chosenRole} options={roleOptions} onValueChange={setRoleId} />}</Field>
        </div>
      </Dialog>
    </div>
  );
}
