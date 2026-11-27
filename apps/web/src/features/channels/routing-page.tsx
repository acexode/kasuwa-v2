'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';

type Queue = { id: string; name: string; mode: 'PUSH' | 'PULL'; requiredSkills: string[]; channels: string[]; firstResponseMinutes: number | null; nextResponseMinutes: number | null; overflowAfterMinutes: number | null; memberIds: string[]; waiting: number };
type Agent = { memberId: string; name: string | null; presence: 'ONLINE' | 'AWAY' | 'OFFLINE'; skills: string[]; capacity: Record<string, number>; openConversations: number };

const PRESENCE_COLOR = { ONLINE: 'green', AWAY: 'amber', OFFLINE: 'gray' } as const;

export function RoutingPage() {
  const t = useTranslations('routing');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'routing');
  const queues = useQuery({ queryKey: [...key, 'queues'], queryFn: async () => (await api.get<{ data: Queue[] }>('/routing/queues')).data });
  const agents = useQuery({ queryKey: [...key, 'agents'], queryFn: async () => (await api.get<{ data: Agent[] }>('/routing/agents')).data });
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'PUSH' | 'PULL'>('PUSH');
  const [skills, setSkills] = useState('');
  const [first, setFirst] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const create = useMutation({
    mutationFn: () => api.post('/routing/queues', { name, mode, requiredSkills: skills.split(',').map((s) => s.trim()).filter(Boolean), firstResponseMinutes: first ? Number(first) : undefined }),
    onSuccess: () => { notify.success(t('created')); setName(''); setSkills(''); setFirst(''); refresh(); },
    onError: (e) => notify.error(e),
  });
  const patchAgent = useMutation({ mutationFn: (v: { id: string; body: Record<string, unknown> }) => api.patch(`/routing/agents/${v.id}`, v.body), onSuccess: refresh, onError: (e) => notify.error(e) });
  const toggleMember = useMutation({
    mutationFn: (v: { q: Queue; memberId: string }) => api.patch(`/routing/queues/${v.q.id}`, { memberIds: v.q.memberIds.includes(v.memberId) ? v.q.memberIds.filter((m) => m !== v.memberId) : [...v.q.memberIds, v.memberId] }),
    onSuccess: refresh, onError: (e) => notify.error(e),
  });
  const removeQueue = useMutation({ mutationFn: (id: string) => api.delete(`/routing/queues/${id}`), onSuccess: refresh, onError: (e) => notify.error(e) });

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('addQueue')}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('mode')} hint={t('modeHint')}>{(id) => <Select id={id} value={mode} onValueChange={(v) => setMode(v as 'PUSH' | 'PULL')} options={[{ value: 'PUSH', label: t('push') }, { value: 'PULL', label: t('pull') }]} />}</Field>
          <Field label={t('skills')} hint={t('skillsHint')}>{(id) => <Input id={id} value={skills} onChange={(e) => setSkills(e.target.value)} />}</Field>
          <Field label={t('firstResponse')} hint={t('minutes')}>{(id) => <Input id={id} inputMode="numeric" value={first} onChange={(e) => setFirst(e.target.value.replace(/\D/g, ''))} />}</Field>
        </div>
        <div><Button variant="primary" disabled={!name || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button></div>
      </Card>

      {queues.isLoading ? <Skeleton className="h-24" /> : (queues.data ?? []).map((q) => (
        <Card key={q.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <strong>{q.name}</strong><Tag>{q.mode === 'PUSH' ? t('push') : t('pull')}</Tag>
            {q.waiting > 0 && <Tag color="amber">{t('waiting', { count: q.waiting })}</Tag>}
            {q.requiredSkills.map((s) => <Tag key={s} color="purple">{s}</Tag>)}
            <Button className="ml-auto" size="sm" variant="danger" onClick={() => removeQueue.mutate(q.id)}>{t('remove')}</Button>
          </div>
          <div className="flex flex-wrap gap-2" aria-label={t('members')}>
            {(agents.data ?? []).map((a) => (
              <label key={a.memberId} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={q.memberIds.includes(a.memberId)} onChange={() => toggleMember.mutate({ q, memberId: a.memberId })} />{a.name ?? a.memberId.slice(0, 6)}</label>
            ))}
          </div>
        </Card>
      ))}

      <Card className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t('agents')}</h2>
        {(agents.data ?? []).map((a) => (
          <div key={a.memberId} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-40 truncate font-medium">{a.name ?? a.memberId.slice(0, 6)}</span>
            <Tag color={PRESENCE_COLOR[a.presence]}>{t(`presence.${a.presence}`)}</Tag>
            <Select aria-label={t('presenceFor', { name: a.name ?? '' })} className="w-32" value={a.presence} onValueChange={(v) => patchAgent.mutate({ id: a.memberId, body: { presence: v } })}
              options={(['ONLINE', 'AWAY', 'OFFLINE'] as const).map((p) => ({ value: p, label: t(`presence.${p}`) }))} />
            <span className="text-fg-muted">{t('open', { count: a.openConversations })}</span>
            <Input aria-label={t('skillsFor', { name: a.name ?? '' })} className="w-48" defaultValue={a.skills.join(', ')} placeholder={t('skills')}
              onBlur={(e) => patchAgent.mutate({ id: a.memberId, body: { skills: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } })} />
          </div>
        ))}
      </Card>
    </div>
  );
}
