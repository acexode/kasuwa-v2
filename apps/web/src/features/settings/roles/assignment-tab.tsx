'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar, Button, Card, Select } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAction, useData, type Member } from '../security/use-s1';

/** Members holding a role, and a quick way to move another member into it. */
export function AssignmentTab({ roleId }: { roleId: string }) {
  const t = useTranslations('wsettings.roles');
  const members = useData<Member[]>('/members/admin');
  const [pick, setPick] = useState('');
  const assign = useAction((memberId: string) => api.patch(`/members/${memberId}/role`, { roleId }), () => setPick(''));
  const all = members.data ?? [];
  const has = all.filter((m) => m.roleIds.includes(roleId));
  const others = all.filter((m) => !m.roleIds.includes(roleId));
  return (
    <div className="flex flex-col gap-3 pt-3">
      <p className="text-sm text-fg-muted">{t('assignmentHelp')}</p>
      <div className="flex gap-2">
        <Select className="w-64" value={pick} placeholder={t('pickMember')} options={others.map((m) => ({ value: m.id, label: m.name || m.email }))} onValueChange={setPick} aria-label={t('pickMember')} />
        <Button variant="primary" disabled={!pick} loading={assign.isPending} onClick={() => assign.mutate(pick)}>{t('assign')}</Button>
      </div>
      <Card className="divide-y divide-border p-0">
        {has.map((m) => (
          <div key={m.id} className="flex items-center gap-3 p-3">
            <Avatar name={m.name || m.email} size="sm" />
            <Link href={`/${getTenant() ?? ''}/settings/members/${m.id}`} className="flex-1 truncate hover:underline">{m.name || m.email}</Link>
            <span className="text-sm text-fg-muted">{m.email}</span>
          </div>
        ))}
        {has.length === 0 ? <div className="p-3 text-fg-muted">{t('noMembers')}</div> : null}
      </Card>
    </div>
  );
}
