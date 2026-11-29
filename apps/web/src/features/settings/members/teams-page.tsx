'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, Input, Select, SkeletonRows } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useAction, useData, type Member } from '../security/use-s1';

type Team = { id: string; name: string; memberCount: number };
type TeamMember = { userId: string; role: string };

function TeamRow({ team, members }: { team: Team; members: Member[] }) {
  const t = useTranslations('access');
  const list = useData<TeamMember[]>(`/teams/${team.id}/members`);
  const [add, setAdd] = useState('');
  const addM = useAction((userId: string) => api.put(`/teams/${team.id}/members/${userId}`, {}));
  const rm = useAction((userId: string) => api.delete(`/teams/${team.id}/members/${userId}`));
  const del = useAction(() => api.delete(`/teams/${team.id}`));
  const label = (uid: string) => {
    const m = members.find((x) => x.userId === uid);
    return m?.name || m?.email || uid;
  };
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="flex-1 font-medium">{team.name}</span>
        <Button size="sm" variant="ghost" onClick={() => del.mutate()}>{t('teams.delete')}</Button>
      </div>
      <ul className="flex flex-wrap gap-2">
        {(list.data ?? []).map((m) => (
          <li key={m.userId} className="flex items-center gap-1 rounded-full bg-surface-sunken px-2 py-1 text-sm">
            {label(m.userId)}
            <button type="button" aria-label={t('teams.removeMember')} onClick={() => rm.mutate(m.userId)}>×</button>
          </li>
        ))}
      </ul>
      <Select placeholder={t('teams.addMember')} value={add} options={members.map((m) => ({ value: m.userId, label: m.name || m.email }))} onValueChange={(v) => { setAdd(''); addM.mutate(v); }} />
    </Card>
  );
}

export function TeamsPage() {
  const t = useTranslations('access');
  const teams = useData<Team[]>('/teams');
  const members = useData<Member[]>('/members/admin');
  const [name, setName] = useState('');
  const create = useAction(() => api.post('/teams', { name }), () => setName(''));
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('teams.title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('teams.title')}</h1>
      <Card className="flex items-end gap-2">
        <Field label={t('teams.name')} className="flex-1">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Button variant="primary" disabled={!name} onClick={() => create.mutate()}>{t('teams.create')}</Button>
      </Card>
      {teams.isPending && <SkeletonRows count={3} />}
      {(teams.data ?? []).map((tm) => <TeamRow key={tm.id} team={tm} members={members.data ?? []} />)}
    </div>
  );
}
