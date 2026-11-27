'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAction, useData, type Member, type Role } from './use-s1';

export type SharePanelProps = { objectId: string; recordId: string };
type Share = { id: string; granteeType: 'member' | 'team' | 'role'; granteeId: string; access: string };
type Team = { id: string; name: string };

/** Side-panel page `share`: open with `openSidePanel('share', { objectId, recordId })`. */
export default function SharePanel({ objectId, recordId }: SharePanelProps) {
  const t = useTranslations('access');
  const shares = useData<Share[]>(`/access/shares?objectId=${objectId}&recordId=${recordId}`);
  const members = useData<Member[]>('/members/admin');
  const teams = useData<Team[]>('/teams');
  const roles = useData<Role[]>('/roles');
  const [type, setType] = useState<'member' | 'team' | 'role'>('member');
  const [who, setWho] = useState('');
  const [access, setAccess] = useState('read');
  const share = useAction(() => api.post('/access/shares', { objectId, recordId, granteeType: type, granteeId: who, access }), () => setWho(''));
  const unshare = useAction((id: string) => api.delete(`/access/shares/${id}`));
  const options = type === 'member' ? (members.data ?? []).map((m) => ({ value: m.id, label: m.name || m.email }))
    : type === 'team' ? (teams.data ?? []).map((x) => ({ value: x.id, label: x.name }))
    : (roles.data ?? []).map((r) => ({ value: r.id, label: r.label }));
  const nameOf = (s: Share) => (s.granteeType === 'member' ? members.data?.find((m) => m.id === s.granteeId)?.email : s.granteeType === 'team' ? teams.data?.find((x) => x.id === s.granteeId)?.name : roles.data?.find((r) => r.id === s.granteeId)?.label) ?? s.granteeId;
  return (
    <div className="flex flex-col gap-4 p-4">
      <Card className="flex flex-col gap-3">
        <Field label={t('share.shareWith')}>{(id) => <Select id={id} value={type} options={(['member', 'team', 'role'] as const).map((v) => ({ value: v, label: t(`share.${v}`) }))} onValueChange={(v) => { setType(v as typeof type); setWho(''); }} />}</Field>
        <Select value={who} placeholder={t('share.choose')} options={options} onValueChange={setWho} />
        <Field label={t('share.access')}>{(id) => <Select id={id} value={access} options={['read', 'edit', 'full'].map((v) => ({ value: v, label: t(`share.levels.${v}`) }))} onValueChange={setAccess} />}</Field>
        <Button variant="primary" disabled={!who} loading={share.isPending} onClick={() => share.mutate()}>{t('share.share')}</Button>
      </Card>
      <ul className="flex flex-col gap-1">
        {(shares.data ?? []).map((s) => (
          <li key={s.id} className="flex items-center gap-2 text-sm">
            <span className="flex-1">{nameOf(s)} · {t(`share.levels.${s.access}`)}</span>
            <Button size="sm" variant="ghost" onClick={() => unshare.mutate(s.id)}>{t('share.stop')}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
