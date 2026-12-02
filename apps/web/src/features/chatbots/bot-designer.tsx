'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, Field, Input, NumberInput, Skeleton, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BotOutline } from './bot-outline';
import { insertNode, removeNode, type BotNode, type Flow } from './flow-model';

export type Bot = { id: string; name: string; status: 'DRAFT' | 'LIVE' | 'OFF'; flow: Flow; problems: string[]; channels?: string[] };
export type SimOutput = { kind: string; text?: string; buttons?: { id?: string; title: string }[] };
export type Sim = { turns: { input: string | null; outputs: SimOutput[]; status: string }[]; status: string };

const eyebrow = 'text-[11px] font-semibold tracking-[0.08em] text-slate uppercase';

const initialsOf = (n: string) => n.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

/** A WhatsApp-style phone running the saved flow against a test contact. Nothing leaves the workspace. */
export function PhonePreview({ name, sim, onSend, onRestart }: { name: string; sim?: Sim; onSend: (text: string) => void; onRestart: () => void }) {
  const t = useTranslations('chatbots');
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [sim]);
  const waiting = sim?.status === 'ACTIVE';
  const bubble = 'rounded-[10px] px-2.5 py-[7px] text-[12.5px] leading-[1.45] shadow-[0_1px_1px_rgb(0_0_0/0.06)]';
  return (
    <div className="flex flex-col gap-3" data-testid="bot-preview">
      <div className="flex items-center gap-2 text-[12.5px] text-slate-strong">
        {t('designer.testingAs')}
        <span className="inline-flex h-[22px] items-center gap-1.5 pr-2 pl-0.5 text-[12.5px] font-medium text-ink">
          <span className="inline-flex size-5 items-center justify-center rounded-full bg-surface-sunken text-[9px] font-bold text-slate-strong">TC</span>
          {t('designer.sampleContact')}
        </span>
        <span className="flex-1" />
        <button type="button" onClick={onRestart} className="font-semibold text-jade">{t('designer.restart')}</button>
      </div>
      <div className="flex justify-center">
        <div className="box-border h-[600px] w-[300px] rounded-[36px] bg-ink p-2.5">
          <div className="flex h-full flex-col overflow-hidden rounded-[28px] bg-seg-track">
            <div className="flex h-14 flex-none items-center gap-2 border-b border-ring bg-surface px-3 pt-2.5">
              <span className="flex size-[30px] items-center justify-center rounded-full bg-seg-track text-[11px] font-bold text-slate-strong">{initialsOf(name)}</span>
              <span className="flex flex-col"><span className="text-[13.5px] font-semibold">{name}</span><span className="text-[11px] text-slate">{t('designer.businessAccount')}</span></span>
            </div>
            <div className="flex flex-1 flex-col justify-end gap-1.5 overflow-y-auto p-2.5">
              {sim?.turns.map((turn, i) => (
                <div key={i} className="flex flex-col gap-1.5">
                  {turn.input !== null && <div className={`max-w-[84%] self-end bg-jade-tint text-ink ${bubble}`}>{turn.input}</div>}
                  {turn.outputs.map((o, j) =>
                    o.kind === 'buttons' ? (
                      <div key={j} className="w-[84%] self-start overflow-hidden rounded-[10px] bg-surface shadow-[0_1px_1px_rgb(0_0_0/0.06)]">
                        <div className="px-2.5 py-[7px] text-[12.5px] leading-[1.45]">{o.text}</div>
                        {o.buttons?.map((b) => (
                          <button key={b.title} type="button" disabled={!waiting} onClick={() => onSend(b.title)} className="flex h-8 w-full items-center justify-center border-t border-ring text-[12.5px] font-semibold text-jade disabled:opacity-60">{b.title}</button>
                        ))}
                      </div>
                    ) : o.text ? (
                      <div key={j} className={`max-w-[84%] self-start bg-surface text-ink ${bubble}`}>{o.text}</div>
                    ) : o.kind === 'handoff' || o.kind === 'end' ? (
                      <div key={j} className="self-center text-[11px] text-slate">{o.kind === 'handoff' ? t('handoff') : t('result.DONE')}</div>
                    ) : null,
                  )}
                </div>
              ))}
              <div ref={end} />
            </div>
            <form className="mx-2 mb-2.5 flex h-11 flex-none items-center rounded-full bg-surface px-3" onSubmit={(e) => { e.preventDefault(); const v = draft.trim(); if (v && waiting) { onSend(v); setDraft(''); } }}>
              <input aria-label={t('testInputs')} value={draft} disabled={!waiting} onChange={(e) => setDraft(e.target.value)} placeholder={waiting ? t('designer.typeReply') : ''} className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
            </form>
          </div>
        </div>
      </div>
      <span className="text-[12.5px] leading-[1.5] text-slate">{t('designer.previewNote')}</span>
    </div>
  );
}

function StepEditor({ node, onChange, onDelete }: { node: BotNode; onChange: (n: BotNode) => void; onDelete: () => void }) {
  const t = useTranslations('chatbots');
  const [json, setJson] = useState(() => JSON.stringify(node, null, 2));
  const [err, setErr] = useState('');
  useEffect(() => { setJson(JSON.stringify(node, null, 2)); setErr(''); }, [node]);
  const set = (k: string, v: unknown) => onChange({ ...node, [k]: v });
  const str = (k: string) => (typeof node[k] === 'string' ? (node[k] as string) : '');
  const text = (k: string, label: string) => <Field label={label} key={k}>{(id) => <Input id={id} value={str(k)} onChange={(e) => set(k, e.target.value)} />}</Field>;
  const buttons = (node.buttons as { id: string; title: string; next?: string }[] | undefined) ?? [];
  const rules = (node.rules as { op: string; value?: string; next?: string }[] | undefined) ?? [];
  return (
    <div className="flex flex-col gap-3.5" data-testid="bot-step-editor">
      <span className={eyebrow}>{t('designer.stepEyebrow', { type: t(`node.${node.type}`) })}</span>
      {'text' in node || ['message', 'question', 'buttons', 'handoff', 'ai_answer', 'end'].includes(node.type) ? <Field label={t('designer.text')}>{(id) => <Textarea id={id} rows={3} value={str('text')} onChange={(e) => set('text', e.target.value)} />}</Field> : null}
      {node.type === 'question' && <>{text('variable', t('designer.variable'))}{text('validate', t('designer.validate'))}</>}
      {node.type === 'condition' && <>
        {text('variable', t('designer.variable'))}
        {rules.map((r, i) => (
          <div key={i} className="grid grid-cols-[88px_minmax(0,1fr)] gap-2">
            <Input aria-label={t('designer.op')} value={r.op} onChange={(e) => set('rules', rules.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))} />
            <Input aria-label={t('designer.value')} value={r.value ?? ''} onChange={(e) => set('rules', rules.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
          </div>
        ))}
        <Button size="sm" variant="ghost" className="self-start" onClick={() => set('rules', [...rules, { op: 'eq', value: '' }])}>{t('designer.addRule')}</Button>
      </>}
      {node.type === 'buttons' && <>
        <span className="text-xs font-medium text-slate">{t('designer.buttons')}</span>
        {buttons.map((b, i) => <Input key={b.id} aria-label={t('designer.buttonTitle', { n: i + 1 })} value={b.title} onChange={(e) => set('buttons', buttons.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />)}
        <Button size="sm" variant="ghost" className="self-start" disabled={buttons.length >= 10} onClick={() => set('buttons', [...buttons, { id: `b${buttons.length + 1}_${Date.now().toString(36)}`, title: '' }])}>{t('designer.addButton')}</Button>
      </>}
      {node.type === 'set_field' && <>{text('target', t('designer.target'))}{text('field', t('designer.field'))}{text('value', t('designer.value'))}</>}
      {node.type === 'ai_answer' && <Field label={t('designer.maxTurnsLabel')}>{(id) => <NumberInput id={id} min={1} value={typeof node.maxTurns === 'number' ? node.maxTurns : null} onValueChange={(n) => set('maxTurns', n ?? 5)} />}</Field>}
      <details className="text-sm">
        <summary className="cursor-pointer text-slate">{t('designer.advanced')}</summary>
        <Textarea aria-label={t('designer.nodeJson')} rows={8} className="mt-2 font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} onBlur={() => { try { const v = JSON.parse(json) as BotNode; if (v.id === node.id && v.type) { onChange(v); setErr(''); } else setErr(t('designer.idLocked')); } catch { setErr(t('badJson')); } }} />
        {err && <p role="alert" className="mt-1 text-xs text-danger">{err}</p>}
      </details>
      <Button size="sm" variant="ghost" className="self-start text-status-critical-text" onClick={onDelete}>{t('designer.deleteStep')}</Button>
    </div>
  );
}

function TestLog({ sim }: { sim?: Sim }) {
  const t = useTranslations('chatbots');
  if (!sim) return null;
  return (
    <ol className="flex flex-col" aria-label={t('transcript')}>
      {sim.turns.map((turn, i) => (
        <li key={i} className="flex flex-col gap-1 border-b border-divider py-2 text-[13px]">
          {turn.input !== null && <span className="text-slate-strong">→ {turn.input}</span>}
          {turn.outputs.map((o, j) => <span key={j}>{o.text}{o.buttons ? ` [${o.buttons.map((b) => b.title).join(' | ')}]` : ''}{o.kind === 'handoff' ? ` (${t('handoff')})` : ''}</span>)}
        </li>
      ))}
      <li className="pt-2 text-[13px] text-slate">{t(`result.${sim.status}`)}</li>
    </ol>
  );
}

export function BotDesigner({ id }: { id: string }) {
  const t = useTranslations('chatbots');
  const tenant = useParams<{ tenant: string }>()?.tenant;
  const qc = useQueryClient();
  const key = qk(getTenant(), 'chatbots');
  const bots = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Bot[] }>('/chatbots')).data });
  const bot = bots.data?.find((b) => b.id === id);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<'preview' | 'step' | 'log'>('preview');
  const [inputs, setInputs] = useState<string[]>([]);
  useEffect(() => { if (bot && !flow) setFlow(bot.flow); }, [bot, flow]);

  const simKey = qk(getTenant(), 'chatbot-sim', id, inputs.join('\u0001'));
  const sim = useQuery({ queryKey: simKey, queryFn: async () => (await api.post<{ data: Sim }>(`/chatbots/${id}/simulate`, { inputs })).data, enabled: !!bot, staleTime: Infinity });

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/chatbots/${id}`, body),
    onSuccess: () => { setDirty(false); void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'chatbot-sim', id) }); },
    onError: (e) => notify.error(e),
  });
  const change = (f: Flow) => { setFlow(f); setDirty(true); };
  const node = useMemo(() => flow?.nodes.find((n) => n.id === sel), [flow, sel]);

  if (bots.isLoading || (bot && !flow)) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;
  if (!bot || !flow) return <Banner tone="danger">{t('designer.notFound')}</Banner>;
  const live = bot.status === 'LIVE';
  const chip = live ? 'bg-tag-jade text-tag-jade-fg' : 'bg-tag-stone text-tag-stone-fg';
  const dot = live ? 'bg-tag-jade-fg' : 'bg-tag-stone-dot';

  return (
    <div className="flex h-full flex-col bg-surface" data-testid="bot-designer">
      <header className="flex min-h-[60px] items-center gap-2.5 border-b border-ring px-6 py-2 [--k-ctl-h:36px] [--k-ctl-h-sm:36px]">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[18px] font-semibold">{bot.name}</h1>
            <span className={`inline-flex h-[22px] items-center gap-[5px] rounded-[3px] px-[7px] text-[12.5px] font-semibold whitespace-nowrap ${chip}`}><span aria-hidden className={`size-1.5 rounded-full ${dot}`} />{t(`status.${bot.status}`)}</span>
          </div>
          <span className="text-[12.5px] text-slate">{t('designer.subtitle', { n: flow.nodes.length })}</span>
        </div>
        <Link href={`/${tenant}/chatbots`} className="text-[13.5px] text-slate-strong hover:text-ink">{t('designer.all')}</Link>
        <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate({ flow }, { onSuccess: () => notify.success(t('saved')) })}>{t('save')}</Button>
        {live ? <Button variant="secondary" onClick={() => save.mutate({ status: 'OFF' })}>{t('turnOff')}</Button> : <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate({ flow, status: 'LIVE' }, { onSuccess: () => notify.success(t('saved')) })}>{t('goLive')}</Button>}
      </header>
      {bot.problems.length > 0 && <Banner tone="warning"><ul role="alert">{bot.problems.map((p) => <li key={p}>{p}</li>)}</ul></Banner>}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <BotOutline
            flow={flow} selected={sel}
            onSelect={(nid) => { setSel(nid); setTab('step'); }}
            onInsert={(type, at) => { const r = insertNode(flow, type, at); change(r.flow); setSel(r.id); setTab('step'); }}
          />
        </div>
        <aside className="flex w-[400px] shrink-0 flex-col gap-3.5 overflow-y-auto border-l border-ring bg-surface px-5 py-[18px] [--k-ctl-h:34px]">
          <div role="tablist" className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-seg-track p-0.5">
            {(['preview', 'step', 'log'] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`h-8 rounded-[8px] text-[13px] ${tab === k ? 'bg-surface font-semibold text-ink shadow-[0_0_0_1px_var(--k-ring)]' : 'font-medium text-slate-strong'}`}>
                {t(`designer.tab.${k}`)}{k === 'log' && sim.data ? <span className="ml-1.5 font-normal text-slate">{sim.data.turns.length}</span> : null}
              </button>
            ))}
          </div>
          {tab === 'preview' && (
            <>
              {dirty && <p className="text-xs text-champagne-text">{t('designer.saveToPreview')}</p>}
              <PhonePreview name={bot.name} sim={sim.data} onSend={(v) => setInputs([...inputs, v])} onRestart={() => setInputs([])} />
            </>
          )}
          {tab === 'step' && (node ? <StepEditor node={node} onChange={(n) => change({ ...flow, nodes: flow.nodes.map((x) => (x.id === n.id ? n : x)) })} onDelete={() => { change(removeNode(flow, node.id)); setSel(null); }} /> : <p className="text-slate">{t('designer.pickStep')}</p>)}
          {tab === 'log' && <TestLog sim={sim.data} />}
        </aside>
      </div>
    </div>
  );
}
