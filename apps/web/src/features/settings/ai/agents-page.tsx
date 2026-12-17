'use client';

import { useQueries } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { AiHistoryIcon, CalendarIcon, ChatbotsIcon, ConversationsIcon, Dialog, DropdownMenu, PlayIcon, PlusIcon, Button, cn, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import {
  aiKeys, useAgentRuns, useAgents, useAiTools, useDeleteAgent, useRunAgent, useSaveAgent, type Agent, type AgentRun, type AgentTrigger, type ToolRow,
} from '@/features/ai/api';
import { Pill, relPrimary, relRowBtn, Seg, type PillTone } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { useData, type Role } from '../security/use-s1';
import { AsideCard, Labelled, LabelledSelect, YouInput } from '../you-ui';
import { moreBtnCls, MoreGlyph } from '../ws-ui';
import { monoText, quietBtn, RowRemove, StatLine, Tag } from './ai-ui';
import { buildCron, describeTrigger, isValidCronExpr, type Days } from './agent-schedule';

export type AgentDraft = Pick<Agent, 'name' | 'prompt' | 'modelTier' | 'tools' | 'roleId' | 'triggers' | 'isActive'> & { id?: string };

const BLANK: AgentDraft = { name: '', prompt: '', modelTier: 'smart', tools: [], roleId: null, triggers: [], isActive: true };
const NONE = '__none';
const DAY = 86_400_000;
const EVENTS = ['record.created', 'record.updated', 'record.deleted'] as const;

export const toAgentDraft = (a: Agent): AgentDraft => ({ id: a.id, name: a.name, prompt: a.prompt, modelTier: a.modelTier, tools: a.tools, roleId: a.roleId, triggers: a.triggers, isActive: a.isActive });

/** Pure: which parts of an agent changed, for the "Unsaved changes" pill. */
export function changedAgentParts(a: AgentDraft, b: AgentDraft): Array<'name' | 'instructions' | 'model' | 'tools' | 'role' | 'triggers' | 'status'> {
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const out: Array<'name' | 'instructions' | 'model' | 'tools' | 'role' | 'triggers' | 'status'> = [];
  if (a.name !== b.name) out.push('name');
  if (a.prompt !== b.prompt) out.push('instructions');
  if (a.modelTier !== b.modelTier) out.push('model');
  if (!same(a.tools, b.tools)) out.push('tools');
  if (a.roleId !== b.roleId) out.push('role');
  if (!same(a.triggers, b.triggers)) out.push('triggers');
  if (a.isActive !== b.isActive) out.push('status');
  return out;
}

/** Pure: runs in the last `days` days, by status. */
export function runStats(runs: AgentRun[], now: number, days = 7) {
  const recent = runs.filter((r) => now - new Date(r.created_at).getTime() <= days * DAY);
  const n = (s: string) => recent.filter((r) => r.status === s).length;
  return { total: recent.length, completed: n('completed'), waiting: n('paused'), failed: n('failed') };
}

const runTone = (s: string): PillTone => (s === 'completed' ? 'jade' : s === 'failed' ? 'critical' : s === 'paused' ? 'champagne' : 'neutral');

/** Short text of a run's output for the side card. */
export const outputText = (o: unknown): string => {
  if (o === null || o === undefined) return '';
  const text = typeof o === 'string' ? o : (typeof (o as { text?: unknown }).text === 'string' ? (o as { text: string }).text : JSON.stringify(o));
  return text.length > 600 ? `${text.slice(0, 600)}…` : text;
};

function TriggerDialog({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (t: AgentTrigger) => void }) {
  const t = useTranslations('w20f.agents.trigger');
  const [kind, setKind] = useState<'cron' | 'record_event'>('cron');
  const [days, setDays] = useState<Days>('weekdays');
  const [time, setTime] = useState('09:00');
  const [cron, setCron] = useState('');
  const [event, setEvent] = useState<string>('record.created');
  const [object, setObject] = useState('');
  const expr = days === 'custom' ? cron.trim() : buildCron(time, days);
  const valid = kind === 'record_event' || (!!expr && (days !== 'custom' || isValidCronExpr(expr)));
  const add = () => {
    onAdd(kind === 'cron' ? { type: 'cron', cron: expr! } : { type: 'record_event', event, ...(object.trim() ? { object: object.trim() } : {}) });
    onClose();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t('title')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={!valid} onClick={add}>{t('add')}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <Seg label={t('kind')} value={kind} onChange={setKind} options={[{ value: 'cron', label: t('schedule') }, { value: 'record_event', label: t('event') }]} size={32} />
        {kind === 'cron' ? (
          <>
            <LabelledSelect label={t('days')} value={days} onValueChange={(v) => setDays(v as Days)} options={[{ value: 'weekdays', label: t('weekdays') }, { value: 'daily', label: t('daily') }, { value: 'custom', label: t('custom') }]} />
            {days === 'custom' ? (
              <Labelled label={t('cron')} hint={t('cronHint')} error={!cron.trim() || isValidCronExpr(cron) ? undefined : t('cronInvalid')}>{(id) => <YouInput id={id} value={cron} placeholder="0 9 * * 1-5" onChange={(e) => setCron(e.target.value)} className="font-mono" />}</Labelled>
            ) : (
              <Labelled label={t('time')} hint={t('utc')}>{(id) => <YouInput id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Labelled>
            )}
          </>
        ) : (
          <>
            <LabelledSelect label={t('whichEvent')} value={event} onValueChange={setEvent} options={EVENTS.map((e) => ({ value: e, label: t(`events.${e}`) }))} />
            <Labelled label={t('object')} hint={t('objectHint')}>{(id) => <YouInput id={id} value={object} placeholder="deal" onChange={(e) => setObject(e.target.value)} />}</Labelled>
          </>
        )}
      </div>
    </Dialog>
  );
}

function RunHistory({ open, onClose, runs }: { open: boolean; onClose: () => void; runs: AgentRun[] }) {
  const t = useTranslations('w20f.agents');
  const f = useFormat();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={t('history.title')} size="lg" footer={<Button variant="secondary" onClick={onClose}>{t('history.close')}</Button>}>
      {runs.length === 0 ? <p className="m-0 text-[14px] text-slate">{t('history.none')}</p> : null}
      <ul className="m-0 flex list-none flex-col p-0">
        {runs.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 border-t border-divider py-2.5 first:border-t-0">
            <Pill tone={runTone(r.status)}>{t(`runStatus.${r.status}`)}</Pill>
            <span className="text-[13px] text-slate">{f.dateTime(r.created_at)}</span>
            {r.error ? <span className="min-w-0 flex-1 text-[13px] text-status-critical-text">{r.error}</span> : null}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export function AgentsPage() {
  const t = useTranslations('w20f.agents');
  const f = useFormat();
  const agents = useAgents();
  const toolsQ = useAiTools();
  const roles = useData<Role[]>('/roles');
  const save = useSaveAgent();
  const del = useDeleteAgent();
  const askConfirm = useConfirm();
  const run = useRunAgent();
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<AgentDraft | null>(null);
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState(false);
  const list = agents.data ?? [];
  const isNew = sel === 'new';

  // Open the first agent once the list arrives, unless the user already chose or started a new one.
  useEffect(() => {
    if (sel === null && list.length) setSel(list[0]!.id);
  }, [sel, list]);

  const current = list.find((a) => a.id === sel) ?? null;
  const base: AgentDraft | null = isNew ? BLANK : current ? toAgentDraft(current) : null;
  const d = edit ?? base;
  const runs = useAgentRuns(current?.id ?? null);
  const perAgent = useQueries({ queries: list.map((a) => ({ queryKey: aiKeys.runs(a.id), queryFn: async () => (await api.get<ItemResponse<AgentRun[]>>(`/ai/agents/${a.id}/runs`)).data })) });
  const now = useMemo(() => Date.now(), [perAgent.length, runs.data]);
  const toolByName = useMemo(() => new Map((toolsQ.data ?? []).map((x) => [x.name, x])), [toolsQ.data]);

  const pick = (id: string) => { setSel(id); setEdit(null); };
  const dirty = !!d && !!base && !!edit && JSON.stringify(edit) !== JSON.stringify(base);
  const set = (patch: Partial<AgentDraft>) => d && setEdit({ ...d, ...patch });

  const words = {
    daily: (x: string) => t('trigger.words.daily', { time: x }),
    weekdays: (x: string) => t('trigger.words.weekdays', { time: x }),
    custom: (x: string) => t('trigger.words.custom', { cron: x }),
    event: (what: string, object: string | null) => (object ? t('trigger.words.eventOn', { what, object }) : t('trigger.words.event', { what })),
    events: Object.fromEntries(EVENTS.map((e) => [e, t(`trigger.events.${e}`)])),
  };

  const submit = () => {
    if (!d) return;
    if (!d.name.trim()) { notify.error(t('nameRequired')); return; }
    save.mutate({ ...d, name: d.name.trim() }, { onSuccess: (a) => { setSel(a.id); setEdit(null); notify.success(t('saved', { name: a.name })); }, onError: (e) => notify.error(e) });
  };

  const freeTools = (toolsQ.data ?? []).filter((x) => !(d?.tools ?? []).includes(x.name) && x.enabled);
  const lastRun = runs.data?.[0] ?? null;
  const stats = runStats(runs.data ?? [], now);
  const roleOptions = [{ value: NONE, label: t('can.noRole') }, ...(roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))];

  const statusPill = (a: { isActive: boolean }) => <Pill tone={a.isActive ? 'jade' : 'champagne'}>{a.isActive ? t('active') : t('paused')}</Pill>;

  return (
    <SettingsPage
      title={t('title')}
      description={t('description')}
      actions={<button type="button" className={cn(relPrimary, '!h-9')} onClick={() => { setSel('new'); setEdit(null); }}><PlusIcon size={16} aria-hidden />{t('new')}</button>}
      aside={
        d && !isNew && current ? (
          <>
            <AsideCard title={t('try.title')} className="!gap-3">
              <div className="flex flex-col gap-2">
                {lastRun ? (
                  <>
                    <span className="flex items-center gap-2 text-[13px] text-slate"><Pill tone={runTone(lastRun.status)}>{t(`runStatus.${lastRun.status}`)}</Pill>{f.dateTime(lastRun.created_at)}</span>
                    {outputText(lastRun.output) || lastRun.error ? (
                      <div className="rounded-nav bg-surface-sunken p-3"><div className="rounded-menu bg-surface px-3 py-2 text-[13px] leading-normal break-words">{lastRun.error ?? outputText(lastRun.output)}</div></div>
                    ) : null}
                  </>
                ) : <span className="text-[13px] text-slate">{t('try.none')}</span>}
              </div>
              <span className="text-[12px] text-slate">{t('try.note')}</span>
              <button type="button" className={cn(relRowBtn, 'w-full')} disabled={dirty || run.isPending} onClick={() => run.mutate({ id: current.id }, { onSuccess: () => notify.success(t('try.started')), onError: (e) => notify.error(e) })}>
                <PlayIcon size={16} aria-hidden />{t('try.run')}
              </button>
            </AsideCard>
            <AsideCard title={t('week.title')} className="!gap-1">
              <div>
                <StatLine label={t('week.runs')} value={f.number(stats.total)} />
                <StatLine label={t('week.completed')} value={f.number(stats.completed)} />
                <StatLine label={t('week.waiting')} value={f.number(stats.waiting)} />
                <StatLine label={t('week.failed')} value={f.number(stats.failed)} />
              </div>
            </AsideCard>
          </>
        ) : null
      }
    >
      {list.length === 0 && !isNew && agents.isSuccess ? (
        <SettingsCard><div className="p-6 text-[14px] text-slate">{t('empty')}</div></SettingsCard>
      ) : null}

      {list.length > 0 ? (
        <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
          {list.map((a, i) => {
            const on = a.id === sel;
            const rs = perAgent[i]?.data;
            const n = rs ? runStats(rs, now).total : null;
            return (
              <button key={a.id} type="button" aria-pressed={on} onClick={() => pick(a.id)} className={cn('flex min-w-0 flex-col gap-1 rounded-menu bg-surface px-3.5 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)]')}>
                <span className="flex items-center gap-2">
                  <span className={cn('flex size-7 flex-none items-center justify-center rounded-menu', on ? 'bg-jade-tint text-jade-text' : 'bg-surface-sunken text-slate-strong')}><ChatbotsIcon size={14} aria-hidden /></span>
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{a.name}</span>
                </span>
                <span className="line-clamp-2 text-[12px] text-slate">{a.prompt.split('\n')[0] || t('noBrief')}</span>
                <span className="flex items-center justify-between">
                  {statusPill(a)}
                  <span className="text-[12px] text-slate">{n === null ? '' : n ? t('runsIn7', { n }) : '—'}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {d && base ? (
        <>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <span className="flex min-w-0 flex-[1_1_220px] items-center gap-2.5 text-[24px] font-semibold tracking-[-0.02em]">
              <span className="min-w-0 break-words">{d.name || t("untitled")}</span>
              {statusPill(d)}
            </span>
            {!isNew ? (
              <>
                <button type="button" className={relRowBtn} onClick={() => setHistory(true)}><AiHistoryIcon size={16} aria-hidden />{t('history.open')}</button>
                <DropdownMenu
                  align="end"
                  trigger={<button type="button" aria-label={t('more')} className={moreBtnCls}><MoreGlyph /></button>}
                  items={[
                    { label: d.isActive ? t('pause') : t('resume'), onSelect: () => set({ isActive: !d.isActive }) },
                    { label: t('delete'), danger: true, onSelect: async () => { if (current && await askConfirm({ title: t('confirmDeleteTitle', { name: current.name }), description: t('confirmDeleteBody'), danger: true })) del.mutate(current.id, { onSuccess: () => { setSel(null); setEdit(null); notify.success(t('deleted')); }, onError: (e) => notify.error(e) }); } },
                  ]}
                />
              </>
            ) : null}
          </div>

          <SettingsCard>
            <SettingsBlock title={t('job.title')} description={t('job.description')}>
              <Labelled label={t('job.name')}>{(id) => <YouInput id={id} maxLength={80} value={d.name} onChange={(e) => set({ name: e.target.value })} />}</Labelled>
              <Labelled label={t('job.instructions')}>{(id) => <Textarea id={id} rows={6} value={d.prompt} onChange={(e) => set({ prompt: e.target.value })} className="min-h-[120px]" />}</Labelled>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium">{t('job.model')}</span>
                <Seg label={t('job.model')} size={32} value={d.modelTier} onChange={(v) => set({ modelTier: v })} options={[{ value: 'smart', label: t('job.smart') }, { value: 'fast', label: t('job.fast') }]} />
              </div>
            </SettingsBlock>
            <SettingsBlock title={t('can.title')} description={t('can.description')}>
              <LabelledSelect label={t('can.role')} value={d.roleId ?? NONE} options={roleOptions} onValueChange={(v) => set({ roleId: v === NONE ? null : v })} />
              <div className="flex flex-col gap-1.5">
                {d.tools.map((name) => {
                  const tool: ToolRow | undefined = toolByName.get(name);
                  return (
                    <div key={name} className="flex min-h-9 items-center gap-2.5 rounded-menu bg-surface-sunken px-3 text-[13px]">
                      <span className={monoText}>{name}</span>
                      {tool ? <Tag>{t(`kind.${tool.kind}`)}</Tag> : null}
                      <span className="flex-1" />
                      <span className={cn(tool?.needsApproval ? 'font-semibold text-champagne-text' : 'text-slate')}>{!tool ? t('can.unknown') : tool.needsApproval ? t('can.asks') : t('can.alone')}</span>
                      <RowRemove label={t('can.remove', { name })} onClick={() => set({ tools: d.tools.filter((x) => x !== name) })} />
                    </div>
                  );
                })}
                {d.tools.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('can.none')}</p> : null}
              </div>
              <DropdownMenu
                className="max-h-72 overflow-y-auto"
                trigger={<button type="button" disabled={freeTools.length === 0} className={quietBtn}><PlusIcon size={16} aria-hidden />{t('can.add')}</button>}
                items={freeTools.map((x) => ({ label: x.name, onSelect: () => set({ tools: [...d.tools, x.name] }) }))}
              />
            </SettingsBlock>
            <SettingsBlock title={t('when.title')}>
              <div className="flex flex-col gap-1.5">
                {d.triggers.map((tr, i) => (
                  <div key={i} className="flex min-h-10 items-center gap-2.5 rounded-menu px-3 text-[14px] shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                    <span className="flex-none text-slate-strong">{tr.type === 'cron' ? <CalendarIcon size={14} aria-hidden /> : <ConversationsIcon size={14} aria-hidden />}</span>
                    <span className="min-w-0 flex-1 truncate">{describeTrigger(tr, words)}</span>
                    <RowRemove label={t('when.remove')} onClick={() => set({ triggers: d.triggers.filter((_, j) => j !== i) })} />
                  </div>
                ))}
                {d.triggers.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('when.none')}</p> : null}
              </div>
              <button type="button" className={quietBtn} onClick={() => setAdding(true)}><PlusIcon size={16} aria-hidden />{t('when.add')}</button>
            </SettingsBlock>
          </SettingsCard>
        </>
      ) : null}

      <TriggerDialog open={adding} onClose={() => setAdding(false)} onAdd={(tr) => d && set({ triggers: [...d.triggers, tr] })} />
      <RunHistory open={history} onClose={() => setHistory(false)} runs={runs.data ?? []} />
      <SaveBar
        dirty={dirty || (isNew && !!edit)}
        canSave={!!d && !!d.name.trim()}
        saving={save.isPending}
        summary={d && base ? changedAgentParts(base, d).map((p) => t(`summary.${p}`)).join(' · ') : ''}
        onDiscard={() => { setEdit(null); if (isNew) setSel(list[0]?.id ?? null); }}
        onSave={submit}
      />
    </SettingsPage>
  );
}
