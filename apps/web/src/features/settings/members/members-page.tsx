'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, Button, Card, Dialog, DropdownMenu, Field, Input, Select, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { useAction, useData, type Member, type Role } from '../security/use-s1';

type Invitation = { id: string; email: string; roleId: string; status: string; expiresAt: string };

export function MembersPage() {
  const t = useTranslations('access');
  const confirm = useConfirm();
  const members = useData<Member[]>('/members');
  const roles = useData<Role[]>('/roles');
  const invites = useData<Invitation[]>('/invitations');
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.id, label: r.label }));
  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.label ?? '';
  const chosenRole = roleId || roleOptions[0]?.value || '';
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
      <Card className="divide-y divide-border p-0">
        {(members.data ?? []).map((m) => (
          <div key={m.id} className="flex items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{m.name || m.email}</div>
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
