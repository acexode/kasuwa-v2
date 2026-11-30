'use client';

import { useTranslations } from 'next-intl';
import { Fragment, useMemo, type ReactNode } from 'react';
import {
  AddTaskIcon, ApiIcon, ApprovalsIcon, CheckIcon, ChevronsRightIcon, CloseIcon, ClockIcon, ConditionIcon, ConversationsIcon, AskAiIcon, DropdownMenu, EditPencilIcon, EmailIcon, FilterIcon, FormsIcon, GlobeMeridianIcon,
  LoadingIcon, NotificationsIcon, PlusIcon, ScriptDocIcon, SearchIcon, ShuffleIcon, TrashIcon, TriggerIcon, type IconComponent, type MenuItem,
} from '@kasuwa/ui';
import type { StepRunState, WorkflowStep } from './api';
import { STEP_CATALOG } from './catalog';
import { CodeChip } from './flow-parts';
import { insertStep, TRIGGER_NODE_ID, type Def, type InsertPoint } from './graph';
import { typeLabel } from './labels';

const ICONS: Record<string, IconComponent> = {
  trigger: TriggerIcon, create_record: AddTaskIcon, update_record: EditPencilIcon, delete_record: TrashIcon, upsert_record: EditPencilIcon, find_records: SearchIcon, pick_record: ShuffleIcon,
  send_email: EmailIcon, create_task: AddTaskIcon, notify_member: NotificationsIcon, http_request: GlobeMeridianIcon, code: ScriptDocIcon, call_logic_function: ApiIcon,
  filter: FilterIcon, if_else: ConditionIcon, iterator: LoadingIcon, delay: ClockIcon, wait_for_event: ClockIcon, form: FormsIcon, approval: ApprovalsIcon,
  ai_agent: AskAiIcon, ai_classify: AskAiIcon, send_whatsapp: ConversationsIcon,
};
export const stepIcon = (type: string): IconComponent => ICONS[type] ?? TriggerIcon;

const short = (v: unknown, n = 42) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? '';
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const has = (v: unknown) => v !== undefined && v !== null && v !== '' && !(typeof v === 'object' && Object.keys(v as object).length === 0);

/** One quiet line under a step's title: the settings that matter, with references as code chips. */
export function summarize(type: string, s: Record<string, unknown>, retries = 0): ReactNode[] {
  const parts: ReactNode[] = [];
  const lead = (label: string, v: unknown) => { if (has(v)) parts.push(<Fragment key={label}>{label} <CodeChip>{short(v)}</CodeChip></Fragment>); };
  if (type === 'http_request') { if (has(s.url)) parts.push(`${String(s.method ?? 'GET')} ${short(s.url, 46)}`); }
  else if (type === 'delay') { if (has(s.durationMs)) parts.push(`${Math.round(Number(s.durationMs) / 3600000)}h`); else lead('Until', s.until); }
  else if (type === 'send_email') lead('To', s.to);
  else if (type === 'create_task') lead('Owner', s.assigneeId);
  else if (type === 'notify_member') lead('To', s.memberId);
  else if (type === 'if_else' || type === 'filter') lead('If', s.filter);
  else if (type === 'iterator') lead('Over', s.items);
  else if (type.startsWith('ai_')) lead('From', s.text ?? s.prompt);
  else if (type === 'approval') lead('Process', s.processId);
  else lead('On', s.object ?? s.event ?? s.formId ?? s.expression);
  if (retries > 0) parts.push(`retries ${retries}×`);
  return parts.map((p, i) => <Fragment key={i}>{i > 0 && ' · '}{p}</Fragment>);
}

type Ctx = {
  run?: Record<string, StepRunState>; def: Def; selectedId: string | null; readOnly?: boolean; onSelect: (id: string | null) => void; onInsert: (type: string, at: InsertPoint) => void;
  t: ReturnType<typeof useTranslations>;
};

export function Connector({ h, children }: { h: number; children?: ReactNode }) {
  return (
    <div className="relative flex items-center justify-center" style={{ height: h }}>
      <span aria-hidden className="absolute top-0 bottom-0 w-[1.5px] bg-text-disabled" style={{ left: 'calc(50% - 0.75px)' }} />
      {children}
    </div>
  );
}

function Insert({ at, ctx, h = 30 }: { at: InsertPoint; ctx: Ctx; h?: number }) {
  const { t, readOnly, onInsert } = ctx;
  const groups = ['records', 'messaging', 'integration', 'flow', 'ai'] as const;
  const items: MenuItem[] = groups.flatMap((g, i) => [
    ...(i ? [{ type: 'separator' } as MenuItem] : []),
    { type: 'label', label: t(`insert.${g}`) } as MenuItem,
    ...STEP_CATALOG.filter((s) => s.group === g).map((s): MenuItem => ({ label: typeLabel(t, s.type), onSelect: () => onInsert(s.type, at) })),
  ]);
  return (
    <Connector h={h}>
      {!readOnly && (
        <DropdownMenu
          align="center"
          items={items}
          trigger={<button type="button" aria-label={t('insert.label')} className="relative z-[1] flex size-5 items-center justify-center rounded-[5px] border border-ring-control bg-surface p-0 text-slate hover:bg-surface-sunken"><PlusIcon size={11} strokeWidth={2.4} /></button>}
        />
      )}
    </Connector>
  );
}

function StepCard({ id, step, ctx }: { id: string; step?: WorkflowStep; ctx: Ctx }) {
  const { t, selectedId, onSelect, def } = ctx;
  const isTrigger = id === TRIGGER_NODE_ID;
  const kind = isTrigger ? 'trigger' : step!.type;
  const on = selectedId === id;
  const Ico = isTrigger ? TriggerIcon : stepIcon(step!.type);
  const trig = def.trigger;
  const label = isTrigger ? t('flow.triggerEyebrow', { type: typeLabel(t, trig.type) }) : typeLabel(t, step!.type);
  const title = isTrigger ? typeLabel(t, trig.type) : step!.name || typeLabel(t, step!.type);
  const body = isTrigger ? summarize('trigger', trig.settings) : summarize(step!.type, step!.settings, step!.retries);

  if (!isTrigger && step!.type === 'if_else') {
    return (
      <div className="flex justify-center">
        <button
          type="button" data-testid="node-if_else" aria-pressed={on} onClick={() => onSelect(id)}
          className={`relative z-[1] inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-[5px] text-[12.5px] text-ink ${on ? 'bg-primary-subtle shadow-[0_0_0_1px_var(--k-jade)]' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring-control)]'}`}
        >
          <ConditionIcon size={13} strokeWidth={2} />
          {step!.name || (has(step!.settings.filter) ? <>{t('flow.if')} <CodeChip>{short(step!.settings.filter, 34)}</CodeChip></> : t('flow.ifUnset'))}
        </button>
      </div>
    );
  }
  return (
    <div
      role="button" tabIndex={0} aria-pressed={on} data-testid={`node-${kind}`}
      onClick={() => onSelect(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id); } }}
      className={`relative z-[1] flex min-h-[60px] w-full cursor-pointer items-center gap-2.5 rounded-[4px] px-3 py-2.5 ${ctx.run && !isTrigger && !ctx.run[id] ? 'opacity-50 ' : ''}${on ? 'bg-primary-subtle shadow-[inset_3px_0_0_var(--k-jade),0_0_0_1px_var(--k-jade)]' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}
    >
      <span className="flex size-[30px] flex-none items-center justify-center rounded-[6px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><Ico size={15} strokeWidth={2} /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[10.5px] font-semibold tracking-[0.08em] text-slate uppercase">{label}</span>
        <span className="text-[13.5px] leading-[1.3] font-semibold">{title}</span>
        {body.length > 0 && <span className="text-[12.5px] leading-[1.6] text-slate-strong">{body}</span>}
      </span>
      {ctx.run && <RunMark rs={ctx.run[id]} isTrigger={isTrigger} />}
    </div>
  );
}

const secs = (rs?: StepRunState) => (rs?.startedAt && rs.finishedAt ? `${((Date.parse(rs.finishedAt) - Date.parse(rs.startedAt)) / 1000).toFixed(1)}s` : '');

/** Per-step outcome on a run: tick or cross with the time taken; steps that never ran show a skip chevron. */
function RunMark({ rs, isTrigger }: { rs?: StepRunState; isTrigger: boolean }) {
  const st = rs?.status ?? (isTrigger ? 'SUCCESS' : '');
  const ok = st === 'SUCCESS' || st === 'COMPLETED';
  const bad = st === 'FAILED';
  const Ico = !st ? ChevronsRightIcon : ok ? CheckIcon : bad ? CloseIcon : ClockIcon;
  return (
    <span className={`flex flex-none flex-col items-center gap-0.5 ${bad ? 'text-status-critical-text' : ok ? 'text-jade-text' : 'text-slate'}`}>
      <Ico size={13} strokeWidth={2.6} />
      <span className="font-mono text-[11px] text-slate">{secs(rs)}</span>
    </span>
  );
}

export function BranchLabel({ children }: { children: ReactNode }) {
  return <span className="relative z-[1] self-center rounded-full bg-surface px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{children}</span>;
}

type Col = { label?: string; at: InsertPoint; ids: string[] };

/** Side-by-side columns with a rail across the top, one per target. */
function Columns({ cols, ctx }: { cols: Col[]; ctx: Ctx }) {
  const n = cols.length;
  return (
    <>
      <Connector h={16} />
      <div className="relative h-[1.5px] bg-text-disabled" style={{ margin: `0 calc((100% - ${(n - 1) * 20}px) / ${n * 2})` }} />
      <div className="grid gap-5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {cols.map((c, i) => (
          <div key={i} className="flex min-w-0 flex-col items-stretch">
            <Connector h={18} />
            {c.label && <BranchLabel>{c.label}</BranchLabel>}
            {c.ids.length ? <Chain ids={c.ids} at={c.at} ctx={ctx} seen={[]} lead /> : <Insert at={c.at} ctx={ctx} h={30} />}
          </div>
        ))}
      </div>
    </>
  );
}

function Chain({ ids, at, ctx, seen, lead }: { ids: string[]; at: InsertPoint; ctx: Ctx; seen: string[]; lead?: boolean }) {
  const { def, t } = ctx;
  if (ids.length === 0) return null;
  if (ids.length > 1) return <Columns cols={ids.map((id) => ({ at: { after: id, handle: 'next' as const }, ids: [id] }))} ctx={ctx} />;
  const id = ids[0]!;
  const step = def.steps.find((s) => s.id === id);
  if (!step || seen.includes(id)) return null;
  const nextSeen = [...seen, id];
  const tail = (
    <>
      <Chain ids={step.nextStepIds} at={{ after: id, handle: 'next' }} ctx={ctx} seen={nextSeen} />
      {!step.nextStepIds.length && <Insert at={{ after: id, handle: 'next' }} ctx={ctx} h={22} />}
    </>
  );
  return (
    <>
      <Insert at={at} ctx={ctx} h={lead ? 26 : 30} />
      <StepCard id={id} step={step} ctx={ctx} />
      {step.type === 'if_else' ? (
        <Columns
          ctx={ctx}
          cols={[
            { label: t('flow.yes'), at: { after: id, handle: 'true' }, ids: step.branches?.true ?? [] },
            { label: t('flow.no'), at: { after: id, handle: 'false' }, ids: step.branches?.false ?? [] },
          ]}
        />
      ) : step.type === 'iterator' ? (
        <>
          {step.body?.length ? <Columns ctx={ctx} cols={[{ label: t('flow.each'), at: { after: id, handle: 'body' }, ids: step.body }]} /> : null}
          {tail}
        </>
      ) : tail}
    </>
  );
}

type Props = { run?: Record<string, StepRunState>; def: Def; selectedId: string | null; onSelect: (id: string | null) => void; onChange: (def: Def) => void; readOnly?: boolean };

/** The workflow as a top-to-bottom outline: trigger, steps joined by a rail with "+" insert points, branches side by side. */
export function WorkflowCanvas({ run, def, selectedId, onSelect, onChange, readOnly }: Props) {
  const t = useTranslations('workflows');
  const ctx: Ctx = useMemo(
    () => ({ run, def, selectedId, readOnly, onSelect, t, onInsert: (type, at) => { const r = insertStep(def, type, at); onChange(r.def); onSelect(r.id); } }),
    [run, def, selectedId, readOnly, onSelect, onChange, t],
  );
  return (
    <div
      data-testid="workflow-canvas"
      className="h-full min-h-96 w-full overflow-auto px-6 pt-7 pb-10"
      style={{ backgroundColor: 'var(--k-canvas)', backgroundImage: 'radial-gradient(var(--k-ring-control) 1px, transparent 1.2px)', backgroundSize: '16px 16px' }}
      onClick={(e) => { if (e.target === e.currentTarget) onSelect(null); }}
    >
      <div className="mx-auto flex max-w-[640px] flex-col">
        <StepCard id={TRIGGER_NODE_ID} ctx={ctx} />
        <Chain ids={def.trigger.nextStepIds} at={{ after: TRIGGER_NODE_ID, handle: 'next' }} ctx={ctx} seen={[]} />
        {def.trigger.nextStepIds.length === 0 && <Insert at={{ after: TRIGGER_NODE_ID, handle: 'next' }} ctx={ctx} h={30} />}
        <Connector h={16} />
        <div className="flex justify-center"><span className="relative z-[1] rounded-full bg-surface px-2.5 py-[3px] text-xs text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{t('flow.end')}</span></div>
      </div>
    </div>
  );
}

export { TRIGGER_NODE_ID };
