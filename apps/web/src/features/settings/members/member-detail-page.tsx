'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Avatar, Banner, Button, Card, Select, Skeleton, Tabs, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage, SettingsSection } from '../chrome';
import { useAction, useData, type Member, type Role } from '../security/use-s1';

type RoleDetail = Role & { flags: string[] };

function RolesTab({ member, roles }: { member: Member; roles: Role[] }) {
  const t = useTranslations('wsettings.members');
  const current = member.roleIds[0] ?? '';
  const detail = useData<RoleDetail>(`/roles/${current}`, !!current);
  const setRole = useAction((roleId: string) => api.patch(`/members/${member.id}/role`, { roleId }));
  return (
    <div className="flex flex-col gap-4 pt-3">
      <SettingsSection title={t('role')} description={t('roleHelp')}>
        <Select className="w-64" value={current} options={roles.map((r) => ({ value: r.id, label: r.label }))} onValueChange={(v) => setRole.mutate(v)} aria-label={t('role')} />
      </SettingsSection>
      <SettingsSection title={t('effective')} description={t('effectiveHelp')}>
        <div className="flex flex-wrap gap-1.5">
          {(detail.data?.flags ?? []).map((f) => <Tag key={f} color="blue">{f}</Tag>)}
          {detail.data && detail.data.flags.length === 0 ? <span className="text-sm text-fg-muted">{t('noFlags')}</span> : null}
        </div>
      </SettingsSection>
    </div>
  );
}

/** One member: identity, role with its effective permission flags, and account actions. */
export function MemberDetailPage({ memberId }: { memberId: string }) {
  const t = useTranslations('wsettings.members');
  const confirm = useConfirm();
  const router = useRouter();
  const members = useData<Member[]>('/members/admin');
  const roles = useData<Role[]>('/roles');
  const member = members.data?.find((m) => m.id === memberId);
  const act = useAction(async (op: 'deactivate' | 'reactivate' | 'remove' | 'reset-2fa') => {
    if (op === 'remove') await api.delete(`/members/${memberId}`);
    else await api.post(`/members/${memberId}/${op}`);
    if (op === 'remove') router.push(`/${getTenant() ?? ''}/settings/members`);
  });
  if (members.isLoading) return <SettingsPage title={t('title')}><Skeleton className="h-40 w-full" /></SettingsPage>;
  if (!member) return <SettingsPage title={t('title')} crumbs={[{ label: t('title') }]}><Banner tone="danger">{t('notFound')}</Banner></SettingsPage>;
  const name = member.name || member.email;
  const attrs = Object.entries(member.attributes ?? {});
  return (
    <SettingsPage title={name} crumbs={[{ label: t('title') }]}>
      <div className="flex items-center gap-3">
        <Avatar name={name} size="lg" />
        <div className="min-w-0 flex-1"><div className="text-sm text-fg-muted">{member.email}</div></div>
        <Tag color={member.status === 'active' ? 'green' : 'red'}>{member.status}</Tag>
      </div>
      <Tabs defaultValue="roles" items={[
        { value: 'roles', label: t('tabs.roles'), content: <RolesTab member={member} roles={roles.data ?? []} /> },
        { value: 'details', label: t('tabs.details'), content: (
          <Card className="mt-3 divide-y divide-border p-0">
            <div className="flex justify-between p-3"><span className="text-fg-muted">{t('email')}</span><span>{member.email}</span></div>
            <div className="flex justify-between p-3"><span className="text-fg-muted">{t('name')}</span><span>{member.name || '-'}</span></div>
            {attrs.map(([k, v]) => <div key={k} className="flex justify-between p-3"><span className="text-fg-muted">{k}</span><span>{String(v)}</span></div>)}
          </Card>
        ) },
        { value: 'account', label: t('tabs.account'), content: (
          <div className="flex flex-col gap-4 pt-3">
            <SettingsSection title={t('access')} description={t('accessHelp')}>
              <div className="flex flex-wrap gap-2">
                {member.status === 'active'
                  ? <Button onClick={() => act.mutate('deactivate')}>{t('deactivate')}</Button>
                  : <Button onClick={() => act.mutate('reactivate')}>{t('reactivate')}</Button>}
                <Button onClick={async () => { if (await confirm({ title: t('reset2faConfirm', { name }), danger: true })) act.mutate('reset-2fa'); }}>{t('reset2fa')}</Button>
              </div>
            </SettingsSection>
            <SettingsSection title={t('removeTitle')} description={t('removeHelp')} danger>
              <div><Button variant="danger" onClick={async () => { if (await confirm({ title: t('removeConfirm', { name }), danger: true })) act.mutate('remove'); }}>{t('remove')}</Button></div>
            </SettingsSection>
          </div>
        ) },
      ]} />
    </SettingsPage>
  );
}
