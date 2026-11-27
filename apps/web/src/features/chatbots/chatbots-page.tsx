'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';

export type BotNode = { id: string; type: string; [k: string]: unknown };
export type Flow = { start: string | null; nodes: BotNode[] };
type Bot = { id: string; name: string; status: 'DRAFT' | 'LIVE' | 'OFF'; flow: Flow; problems: string[] };
type Sim = { turns: { input: string | null; outputs: { kind: string; text?: string; buttons?: { title: string }[] }[]; status: string }[]; status: string };
type Menu = { id: string; name: string; serviceCode: string; status: 'DRAFT' | 'LIVE' | 'OFF'; webhookUrl: string; problems: string[] };

export const NODE_TYPES = ['message', 'question', 'buttons', 'condition', 'set_field', 'handoff', 'ai_answer', 'end'] as const;

/** Starter node for the builder: sensible defaults per node type, chained after `prev`. */
export function newNode(type: (typeof NODE_TYPES)[number], id: string): BotNode {
  switch (type) {
    case 'message': return { id, type, text: '' };
    case 'question': return { id, type, text: '', variable: 'answer', validate: 'text' };
    case 'buttons': return { id, type, text: '', buttons: [{ id: 'yes', title: 'Yes' }, { id: 'no', title: 'No' }] };
    case 'condition': return { id, type, variable: 'vars.answer', rules: [{ op: 'eq', value: '', next: id }] };
    case 'set_field': return { id, type, target: 'conversation', field: 'priority', value: 'HIGH' };
    case 'handoff': return { id, type, text: '' };
    case 'ai_answer': return { id, type, text: '', maxTurns: 5, exitKeywords: ['menu', 'agent', 'human'] };
    case 'end': return { id, type };
  }
}

/** Links each node to the next one in list order unless it already points somewhere (keeps the simple linear case one click). */
export function chainLinear(nodes: BotNode[]): BotNode[] {
  return nodes.map((n, i) => {
    const next = nodes[i + 1]?.id;
    if (!next || ['handoff', 'end', 'buttons', 'condition'].includes(n.type) || n.next) return n;
    return { ...n, next };
  });
}

function BotCard({ bot }: { bot: Bot }) {
  const t = useTranslations('chatbots');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'chatbots');
  const [json, setJson] = useState(() => JSON.stringify(bot.flow, null, 2));
  const [inputs, setInputs] = useState('');
  const [sim, setSim] = useState<Sim | null>(null);
  const [parseError, setParseError] = useState('');
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/chatbots/${bot.id}`, body),
    onSuccess: () => { notify.success(t('saved')); void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => notify.error(e),
  });
  const simulate = useMutation({
    mutationFn: () => api.post<{ data: Sim }>(`/chatbots/${bot.id}/simulate`, { inputs: inputs.split('\n').map((s) => s.trim()).filter(Boolean) }),
    onSuccess: (r) => setSim(r.data),
    onError: (e) => notify.error(e),
  });
  const addNode = (type: (typeof NODE_TYPES)[number]) => {
    try {
      const flow = JSON.parse(json) as Flow;
      const id = `${type}_${flow.nodes.length + 1}`;
      const nodes = chainLinear([...flow.nodes, newNode(type, id)]);
      setJson(JSON.stringify({ start: flow.start ?? id, nodes }, null, 2));
      setParseError('');
    } catch { setParseError(t('badJson')); }
  };
  const apply = () => {
    try { save.mutate({ flow: JSON.parse(json) as Flow }); setParseError(''); } catch { setParseError(t('badJson')); }
  };
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <strong>{bot.name}</strong><Tag color={bot.status === 'LIVE' ? 'green' : 'gray'}>{t(`status.${bot.status}`)}</Tag>
        <span className="ml-auto flex gap-2">
          <Button size="sm" onClick={() => save.mutate({ status: bot.status === 'LIVE' ? 'OFF' : 'LIVE' })}>{bot.status === 'LIVE' ? t('turnOff') : t('goLive')}</Button>
        </span>
      </div>
      {bot.problems.length > 0 && <ul className="text-sm text-danger" role="alert">{bot.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <div className="flex flex-wrap gap-1" aria-label={t('addNode')}>{NODE_TYPES.map((n) => <Button key={n} size="sm" variant="ghost" onClick={() => addNode(n)}>+ {t(`node.${n}`)}</Button>)}</div>
      <Field label={t('flow')} error={parseError || undefined} hint={t('flowHint')}>{(id) => <Textarea id={id} rows={12} className="font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} />}</Field>
      <div><Button variant="primary" onClick={apply}>{t('save')}</Button></div>
      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <h3 className="text-sm font-medium">{t('test')}</h3>
        <Textarea aria-label={t('testInputs')} rows={3} placeholder={t('testHint')} value={inputs} onChange={(e) => setInputs(e.target.value)} />
        <div><Button onClick={() => simulate.mutate()}>{t('run')}</Button></div>
        {sim && (
          <ol className="flex flex-col gap-2 text-sm" aria-label={t('transcript')}>
            {sim.turns.map((turn, i) => (
              <li key={i}>
                {turn.input !== null && <div className="text-right text-fg-muted">{turn.input}</div>}
                {turn.outputs.map((o, j) => <div key={j} className="rounded bg-surface-hover px-2 py-1">{o.text}{o.buttons ? ` [${o.buttons.map((b) => b.title).join(' | ')}]` : ''}{o.kind === 'handoff' ? ` (${t('handoff')})` : ''}</div>)}
              </li>
            ))}
            <li className="text-fg-muted">{t(`result.${sim.status}`)}</li>
          </ol>
        )}
      </div>
    </Card>
  );
}

function UssdSection() {
  const t = useTranslations('chatbots');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'ussd');
  const menus = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Menu[] }>('/ussd/menus')).data });
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const create = useMutation({ mutationFn: () => api.post('/ussd/menus', { name, serviceCode: code }), onSuccess: () => { setName(''); setCode(''); void qc.invalidateQueries({ queryKey: key }); }, onError: (e) => notify.error(e) });
  const setStatus = useMutation({ mutationFn: (v: { id: string; status: string }) => api.patch(`/ussd/menus/${v.id}`, { status: v.status }), onSuccess: () => void qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('ussd.title')}</h2>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (name && code) create.mutate(); }}>
        <Input aria-label={t('ussd.name')} placeholder={t('ussd.name')} className="w-48" value={name} onChange={(e) => setName(e.target.value)} />
        <Input aria-label={t('ussd.code')} placeholder="*384*55#" className="w-40" value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit">{t('ussd.add')}</Button>
      </form>
      {menus.isLoading ? <Skeleton className="h-8" /> : (menus.data ?? []).map((m) => (
        <div key={m.id} className="flex flex-wrap items-center gap-2 text-sm">
          <strong>{m.name}</strong><span>{m.serviceCode}</span><Tag color={m.status === 'LIVE' ? 'green' : 'gray'}>{t(`status.${m.status}`)}</Tag>
          <code className="break-all text-xs text-fg-muted">{m.webhookUrl}</code>
          <Button size="sm" onClick={() => setStatus.mutate({ id: m.id, status: m.status === 'LIVE' ? 'OFF' : 'LIVE' })}>{m.status === 'LIVE' ? t('turnOff') : t('goLive')}</Button>
        </div>
      ))}
    </Card>
  );
}

export function ChatbotsPage() {
  const t = useTranslations('chatbots');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'chatbots');
  const bots = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Bot[] }>('/chatbots')).data });
  const [name, setName] = useState('');
  const [channel, setChannel] = useState('ALL');
  const create = useMutation({
    mutationFn: () => api.post('/chatbots', { name, channels: channel === 'ALL' ? [] : [channel] }),
    onSuccess: () => { setName(''); void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => notify.error(e),
  });
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-wrap items-end gap-3">
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('channel')}>{(id) => <Select id={id} value={channel} onValueChange={setChannel} options={[{ value: 'ALL', label: t('allChannels') }, ...['WHATSAPP', 'SMS', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'TELEGRAM'].map((c) => ({ value: c, label: c }))]} />}</Field>
        <Button variant="primary" disabled={!name || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button>
      </Card>
      {bots.isLoading ? <Skeleton className="h-24" /> : (bots.data ?? []).map((b) => <BotCard key={b.id} bot={b} />)}
      <UssdSection />
    </div>
  );
}
