'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { ConversationsIcon, EmailIcon, PlusIcon, SearchIcon, Select, Sheet, Skeleton, SmsIcon, WarningIcon, EmptyState, type IconComponent } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage } from '@/features/settings/chrome';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { BodyRow, HeadRow, Initials, Meter, Seg, Surface, relPrimary } from '@/features/relay/relay-ui';
import { btnSecondary32, CardHead, MoreMenu, NoteBar, StatusDot, TypeChip } from './ch-ui';

export type Queue = { id: string; name: string; mode: 'PUSH' | 'PULL'; requiredSkills: string[]; channels: string[]; firstResponseMinutes: number | null; nextResponseMinutes: number | null; overflowAfterMinutes: number | null; memberIds: string[]; waiting: number };
export type Agent = { memberId: string; name: string | null; presence: 'ONLINE' | 'AWAY' | 'OFFLINE'; skills: string[]; capacity: Record<string, number>; openConversations: number };

const CHANNELS = ['WHATSAPP', 'SMS', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'TELEGRAM'];
const CH_ICON: Record<string, IconComponent> = { WHATSAPP: ConversationsIcon, SMS: SmsIcon, WEBCHAT: ConversationsIcon, EMAIL: EmailIcon, MESSENGER: ConversationsIcon, INSTAGRAM: ConversationsIcon, TELEGRAM: ConversationsIcon };
const QUEUE_COLS = 'minmax(0,1fr) 96px 144px minmax(0,1fr) 88px 112px 160px 40px';
const AGENT_COLS = 'minmax(0,1fr) 120px minmax(0,1.2fr) 200px 40px';
const PRESENCE_TONE = { ONLINE: 'ok', AWAY: 'attention', OFFLINE: 'off' } as const;
const SHOWN = 4;

/** Skills typed as "ha, loans" to a clean list. */
export const parseSkills = (s: string): string[] => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))];
/** An agent's load: open work over total capacity (0 capacity reads as "no limit set"). */
export const loadOf = (a: Agent): { open: number; cap: number; pct: number } => {
  const cap = Object.values(a.capacity).reduce((x, y) => x + y, 0);
  return { open: a.openConversations, cap, pct: cap ? (a.openConversations / cap) * 100 : 0 };
};

function QueueSheet({ queue, open, onOpenChange, agents }: { queue: Queue | null; open: boolean; onOpenChange: (o: boolean) => void; agents: Agent[] }) {
  const t = useTranslations('routing');
  const tr = useTranslations('chan.routing');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'routing');
  const init = () => ({ name: queue?.name ?? '', mode: queue?.mode ?? ('PUSH' as 'PUSH' | 'PULL'), skills: (queue?.requiredSkills ?? []).join(', '), first: queue?.firstResponseMinutes ? String(queue.firstResponseMinutes) : '', channels: queue?.channels ?? [], members: queue?.memberIds ?? [] });
  const [f, setF] = useState(init);
  useEffect(() => { if (open) setF(init()); }, [open, queue?.id]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), mode: f.mode, requiredSkills: parseSkills(f.skills), channels: f.channels, firstResponseMinutes: f.first ? Number(f.first) : null, memberIds: f.members };
      return queue ? api.patch(`/routing/queues/${queue.id}`, body) : api.post('/routing/queues', { ...body, firstResponseMinutes: body.firstResponseMinutes ?? undefined });
    },
    onSuccess: () => { notify.success(queue ? tr('saved') : t('created')); void qc.invalidateQueries({ queryKey: key }); onOpenChange(false); },
    onError: (e) => notify.error(e),
  });
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={queue ? queue.name : t('addQueue')} subtitle={tr('sheetHint')} closeLabel={tr('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{tr('cancel')}</button><button type="button" className={relPrimary} disabled={!f.name.trim() || save.isPending} onClick={() => save.mutate()}>{queue ? tr('save') : t('create')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('name')}>{(id) => <YouInput id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Labelled>
        <div className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">{t('mode')}</span>
          <Seg label={t('mode')} size={32} value={f.mode} onChange={(v) => setF({ ...f, mode: v })} options={[{ value: 'PUSH', label: t('push') }, { value: 'PULL', label: t('pull') }]} className="self-start" />
          <span className="text-[12px] text-slate">{t('modeHint')}</span>
        </div>
        <Labelled label={t('skills')} hint={t('skillsHint')}>{(id) => <YouInput id={id} value={f.skills} onChange={(e) => setF({ ...f, skills: e.target.value })} />}</Labelled>
        <Labelled label={t('firstResponse')} hint={t('minutes')}>{(id) => <YouInput id={id} inputMode="numeric" value={f.first} onChange={(e) => setF({ ...f, first: e.target.value.replace(/\D/g, '') })} />}</Labelled>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{tr('channels')}</span>
          <div className="flex flex-wrap gap-2">
            {CHANNELS.map((c) => (
              <label key={c} className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] px-3 text-[13px] ${f.channels.includes(c) ? 'bg-jade-tint font-semibold text-jade-text shadow-[inset_0_0_0_1px_var(--k-jade)]' : 'bg-surface font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]'}`}>
                <input type="checkbox" className="sr-only" checked={f.channels.includes(c)} onChange={() => setF({ ...f, channels: toggle(f.channels, c) })} />
                {tr(`channel.${c}`)}
              </label>
            ))}
          </div>
        </div>
        <fieldset className="flex flex-col gap-2 border-0 p-0" aria-label={t('members')}>
          <legend className="mb-1 p-0 text-[13px] font-medium">{t('members')}</legend>
          {agents.map((a) => (
            <label key={a.memberId} className="flex items-center gap-2.5 text-[14px]">
              <input type="checkbox" checked={f.members.includes(a.memberId)} onChange={() => setF({ ...f, members: toggle(f.members, a.memberId) })} />
              <Initials name={a.name ?? a.memberId} />{a.name ?? a.memberId.slice(0, 6)}
            </label>
          ))}
        </fieldset>
      </div>
    </Sheet>
  );
}

function AgentSheet({ agent, onOpenChange }: { agent: Agent | null; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('routing');
  const tr = useTranslations('chan.routing');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'routing');
  const [skills, setSkills] = useState('');
  const [presence, setPresence] = useState<Agent['presence']>('OFFLINE');
  const [cap, setCap] = useState('');
  useEffect(() => { if (agent) { setSkills(agent.skills.join(', ')); setPresence(agent.presence); setCap(String(Object.values(agent.capacity).reduce((x, y) => x + y, 0) || '')); } }, [agent]);
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { presence, skills: parseSkills(skills) };
      // One number sets every channel the agent already has a limit for; with none yet it applies to all six.
      if (cap !== '' && agent) {
        const per = Math.max(0, Math.round(Number(cap) / Math.max(1, Object.keys(agent.capacity).length || CHANNELS.length)));
        body.capacity = Object.fromEntries((Object.keys(agent.capacity).length ? Object.keys(agent.capacity) : CHANNELS).map((c) => [c, per]));
      }
      return api.patch(`/routing/agents/${agent!.memberId}`, body);
    },
    onSuccess: () => { notify.success(tr('saved')); void qc.invalidateQueries({ queryKey: key }); onOpenChange(false); },
    onError: (e) => notify.error(e),
  });
  return (
    <Sheet open={!!agent} onOpenChange={onOpenChange} title={agent?.name ?? ''} subtitle={tr('agentHint')} closeLabel={tr('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{tr('cancel')}</button><button type="button" className={relPrimary} disabled={save.isPending} onClick={() => save.mutate()}>{tr('save')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('presenceFor', { name: agent?.name ?? '' })}>{(id) => <Select id={id} className="!h-10 !min-h-10 !rounded-nav !bg-surface !px-3 !text-[14px]" value={presence} onValueChange={(v) => setPresence(v as Agent['presence'])} options={(['ONLINE', 'AWAY', 'OFFLINE'] as const).map((p) => ({ value: p, label: t(`presence.${p}`) }))} />}</Labelled>
        <Labelled label={t('skillsFor', { name: agent?.name ?? '' })} hint={t('skillsHint')}>{(id) => <YouInput id={id} value={skills} onChange={(e) => setSkills(e.target.value)} />}</Labelled>
        <Labelled label={tr('limit')} hint={tr('limitHint')}>{(id) => <YouInput id={id} inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))} />}</Labelled>
      </div>
    </Sheet>
  );
}

export function RoutingPage() {
  const t = useTranslations('routing');
  const tr = useTranslations('chan.routing');
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = qk(getTenant(), 'routing');
  const queues = useQuery({ queryKey: [...key, 'queues'], queryFn: async () => (await api.get<{ data: Queue[] }>('/routing/queues')).data });
  const agents = useQuery({ queryKey: [...key, 'agents'], queryFn: async () => (await api.get<{ data: Agent[] }>('/routing/agents')).data });
  const [sheet, setSheet] = useState<{ open: boolean; queue: Queue | null }>({ open: false, queue: null });
  const [agent, setAgent] = useState<Agent | null>(null);
  const [find, setFind] = useState('');
  const removeQueue = useMutation({ mutationFn: (id: string) => api.delete(`/routing/queues/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });
  const list = queues.data ?? [];
  const people = agents.data ?? [];
  const byId = new Map(people.map((a) => [a.memberId, a]));
  const busiest = [...list].sort((a, b) => b.waiting - a.waiting)[0];
  const shown = people.filter((a) => (a.name ?? '').toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <SettingsPage wide title={t('title')} description={tr('description')} actions={<button type="button" className={relPrimary} onClick={() => setSheet({ open: true, queue: null })}><PlusIcon size={16} />{t('addQueue')}</button>}>
      {busiest && busiest.waiting > 0 && (
        <NoteBar icon={<WarningIcon size={16} />} action={<button type="button" className={btnSecondary32} onClick={() => setSheet({ open: true, queue: busiest })}>{tr('addAgents')}</button>}>
          {tr('waitingNote', { name: busiest.name, count: busiest.waiting })}
        </NoteBar>
      )}
      <Surface>
        {queues.isLoading ? <Skeleton className="m-6 h-24" /> : list.length === 0 ? <div className="p-6"><EmptyState title={tr('noQueues')} description={tr('noQueuesHint')} /></div> : (
          <div role="table" aria-label={t('title')} className="overflow-x-auto">
            <div className="min-w-[960px]">
              <HeadRow cols={QUEUE_COLS}><span>{tr('col.queue')}</span><span>{tr('col.channels')}</span><span>{tr('col.how')}</span><span>{tr('col.skills')}</span><span>{tr('col.waiting')}</span><span>{tr('col.first')}</span><span>{tr('col.agents')}</span><span /></HeadRow>
              {list.map((q) => (
                <BodyRow key={q.id} cols={QUEUE_COLS} min={56} className="last:border-b-0">
                  <span className="truncate font-medium">{q.name}</span>
                  <span className="flex items-center gap-1.5 text-slate-strong">
                    {q.channels.length ? q.channels.map((c) => { const I = CH_ICON[c] ?? ConversationsIcon; return <I key={c} size={14} aria-label={tr(`channel.${c}`)} />; }) : <span className="text-[13px] text-slate">{tr('anyChannel')}</span>}
                  </span>
                  <span className="text-[13px] text-slate-strong">{q.mode === 'PUSH' ? tr('pushShort') : tr('pullShort')}</span>
                  <span className="flex min-w-0 flex-wrap gap-1">{q.requiredSkills.length ? q.requiredSkills.map((s) => <TypeChip key={s}>{s}</TypeChip>) : <span className="text-[13px] text-slate">—</span>}</span>
                  <span className={q.waiting > 0 ? 'font-semibold text-champagne-text' : ''}>{q.waiting}</span>
                  <span className="text-[13px] text-slate">{q.firstResponseMinutes ? tr('target', { n: q.firstResponseMinutes }) : '—'}</span>
                  <span className="flex items-center gap-1">
                    {q.memberIds.slice(0, SHOWN).map((m) => <Initials key={m} name={byId.get(m)?.name ?? m} />)}
                    {q.memberIds.length > SHOWN && <span className="text-[12px] text-slate">+{q.memberIds.length - SHOWN}</span>}
                    {q.memberIds.length === 0 && <span className="text-[13px] text-slate">{tr('noAgents')}</span>}
                  </span>
                  <MoreMenu label={tr('queueActions')} items={[
                    { label: tr('edit'), onSelect: () => setSheet({ open: true, queue: q }) },
                    { label: t('remove'), danger: true, onSelect: async () => { if (await confirm({ title: tr('deleteTitle', { name: q.name }), description: tr('deleteBody'), danger: true })) removeQueue.mutate(q.id); } },
                  ]} />
                </BodyRow>
              ))}
            </div>
          </div>
        )}
      </Surface>

      <Surface className="flex flex-col">
        <div className="px-6 py-5">
          <CardHead title={tr('agentsTitle')} hint={tr('agentsHint')} actions={
            <label className="flex h-9 w-[220px] items-center gap-2 rounded-nav bg-surface px-2.5 text-[14px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
              <SearchIcon size={14} aria-hidden />
              <input aria-label={tr('find')} placeholder={tr('find')} value={find} onChange={(e) => setFind(e.target.value)} className="min-w-0 flex-1 border-0 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
            </label>
          } />
        </div>
        {agents.isLoading ? <Skeleton className="m-6 h-24" /> : (
          <div role="table" aria-label={t('agents')} className="overflow-x-auto border-t border-ring">
            <div className="min-w-[760px]">
              <HeadRow cols={AGENT_COLS}><span>{tr('col.agent')}</span><span>{tr('col.status')}</span><span>{tr('col.agentSkills')}</span><span>{tr('col.load')}</span><span /></HeadRow>
              {shown.map((a) => {
                const l = loadOf(a);
                return (
                  <BodyRow key={a.memberId} cols={AGENT_COLS} min={56} className="last:border-b-0">
                    <span className="flex min-w-0 items-center gap-2.5"><Initials name={a.name ?? a.memberId} /><span className="truncate font-medium">{a.name ?? a.memberId.slice(0, 6)}</span></span>
                    <StatusDot tone={PRESENCE_TONE[a.presence]}>{t(`presence.${a.presence}`)}</StatusDot>
                    <span className="flex min-w-0 flex-wrap gap-1">{a.skills.length ? a.skills.map((s) => <TypeChip key={s}>{s}</TypeChip>) : <span className="text-[13px] text-slate">—</span>}</span>
                    <span className="flex items-center gap-2.5">
                      <Meter pct={l.pct} tone={l.cap && l.open >= l.cap ? 'bg-champagne' : 'bg-jade'} />
                      <b className="text-[13px] font-semibold tabular-nums">{l.cap ? tr('loadOf', { open: l.open, cap: l.cap }) : l.open}</b>
                    </span>
                    <MoreMenu label={tr('editAgent')} items={[{ label: tr('editAgent'), onSelect: () => setAgent(a) }]} />
                  </BodyRow>
                );
              })}
            </div>
          </div>
        )}
        <div className="border-t border-divider px-6 py-3 text-[13px] text-slate">{tr('shown', { n: shown.length, total: people.length })}</div>
      </Surface>
      <QueueSheet queue={sheet.queue} open={sheet.open} onOpenChange={(o) => setSheet({ ...sheet, open: o })} agents={people} />
      <AgentSheet agent={agent} onOpenChange={(o) => { if (!o) setAgent(null); }} />
    </SettingsPage>
  );
}
