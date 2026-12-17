'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { PlusIcon, Select, Sheet, TrashIcon } from '@kasuwa/ui';
import { btnSecondary32 } from '@/features/channels/ch-ui';
import { relChip, relChipOn, relPrimary } from '@/features/relay/relay-ui';
import { Labelled, YouInput, selectCls } from '@/features/settings/you-ui';
import { RULE_FIELDS, RULE_FIELD_NAMES, conditionsToCriteria, criteriaToConditions, type Condition, type RuleField } from './rules-summary';
import type { EscalationAction, EscalationRule, EscalationRuleInput, RoutingRule, RoutingRuleInput, SlaMilestone } from './use-ticket-rules';

type Named = { id: string; name: string };
type Member = { memberId: string; name: string };

/** One line per condition: pick the field, then the values (chips for fixed lists, a text box for the subject). */
function ConditionsEditor({ value, onChange, disabled }: { value: Condition[]; onChange: (c: Condition[]) => void; disabled?: boolean }) {
  const t = useTranslations('w24b.rules');
  const used = new Set(value.map((c) => c.field));
  const free = RULE_FIELD_NAMES.filter((f) => !used.has(f));
  const set = (i: number, c: Condition) => onChange(value.map((x, j) => (j === i ? c : x)));
  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 && <p className="m-0 rounded-[10px] bg-surface-sunken px-3 py-2.5 text-[13px] text-slate">{t('sheet.everyTicket')}</p>}
      {value.map((c, i) => (
        <div key={c.field} className="flex flex-col gap-2 rounded-[10px] bg-surface p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
          <div className="flex items-center gap-2">
            <Select
              aria-label={t('sheet.field')}
              className={`${selectCls} flex-1`}
              value={c.field}
              disabled={disabled}
              options={[c.field, ...free].map((f) => ({ value: f, label: t(`fields.${f}`) }))}
              onValueChange={(f) => set(i, { field: f as RuleField, values: [] })}
            />
            <button type="button" aria-label={t('sheet.removeCondition')} disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))} className="inline-flex size-8 flex-none items-center justify-center rounded-nav text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><TrashIcon size={16} aria-hidden /></button>
          </div>
          {RULE_FIELDS[c.field].options ? (
            <div role="group" aria-label={t(`fields.${c.field}`)} className="flex flex-wrap gap-1.5">
              {RULE_FIELDS[c.field].options!.map((o) => {
                const on = c.values.includes(o);
                return (
                  <label key={o} className={`${on ? relChipOn : relChip} cursor-pointer`}>
                    <input type="checkbox" className="sr-only" checked={on} disabled={disabled} onChange={() => set(i, { ...c, values: on ? c.values.filter((v) => v !== o) : [...c.values, o] })} />
                    {t(`values.${c.field}.${o}`)}
                  </label>
                );
              })}
            </div>
          ) : (
            <YouInput aria-label={t('sheet.containsText')} placeholder={t('sheet.containsPlaceholder')} disabled={disabled} value={c.values[0] ?? ''} onChange={(e) => set(i, { ...c, values: [e.target.value] })} />
          )}
        </div>
      ))}
      {free.length > 0 && (
        <button type="button" disabled={disabled} className={`${btnSecondary32} self-start`} onClick={() => onChange([...value, { field: free[0]!, values: [] }])}><PlusIcon size={14} aria-hidden />{t('sheet.addCondition')}</button>
      )}
    </div>
  );
}

const footer = (t: (k: string) => string, onCancel: () => void, onSave: () => void, canSave: boolean, saving: boolean) => (
  <>
    <button type="button" className={btnSecondary32} onClick={onCancel}>{t('sheet.cancel')}</button>
    <button type="button" className={relPrimary} disabled={!canSave || saving} onClick={onSave}>{t('sheet.save')}</button>
  </>
);

/** Create or edit a routing rule: name, conditions, queue. */
export function RoutingRuleSheet({ rule, open, onOpenChange, queues, onSave, disabled }: { rule: RoutingRule | null; open: boolean; onOpenChange: (o: boolean) => void; queues: Named[]; onSave: (input: RoutingRuleInput) => Promise<void>; disabled?: boolean }) {
  const t = useTranslations('w24b.rules');
  const [name, setName] = useState('');
  const [conds, setConds] = useState<Condition[]>([]);
  const [queueId, setQueueId] = useState('');
  const [saving, setSaving] = useState(false);
  const advanced = rule ? criteriaToConditions(rule.criteria) === null : false;
  useEffect(() => {
    if (!open) return;
    setName(rule?.name ?? '');
    setConds((rule && criteriaToConditions(rule.criteria)) || []);
    setQueueId(rule?.queueId ?? queues[0]?.id ?? '');
  }, [open, rule, queues]);
  const save = async () => {
    setSaving(true);
    try { await onSave({ name: name.trim(), criteria: advanced && rule ? rule.criteria : conditionsToCriteria(conds), queueId }); onOpenChange(false); } finally { setSaving(false); }
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={rule ? rule.name : t('routing.new')} subtitle={t('routing.sheetHint')} closeLabel={t('sheet.close')} className="!max-w-[480px]"
      footer={footer(t, () => onOpenChange(false), () => void save(), !disabled && !!name.trim() && !!queueId, saving)}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('sheet.name')}>{(id) => <YouInput id={id} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{t('routing.when')}</span>
          {advanced ? <p className="m-0 rounded-[10px] bg-surface-sunken px-3 py-2.5 text-[13px] text-slate">{t('sheet.advancedKept')}</p> : <ConditionsEditor value={conds} onChange={setConds} disabled={disabled} />}
        </div>
        <Labelled label={t('routing.sendTo')} hint={queues.length ? t('routing.sendToHint') : t('routing.noQueues')}>
          {(id) => <Select id={id} className={selectCls} value={queueId} disabled={disabled} options={queues.map((q) => ({ value: q.id, label: q.name }))} onValueChange={setQueueId} />}
        </Labelled>
      </div>
    </Sheet>
  );
}

type ActionRow = { kind: 'queue' | 'member' | 'assignee' | 'members' | 'raise'; queueId?: string; memberId?: string; memberIds?: string[] };
const KINDS: ActionRow['kind'][] = ['queue', 'member', 'assignee', 'members', 'raise'];

const toRows = (actions: EscalationAction[]): ActionRow[] =>
  actions.map((a) => (a.type === 'reassign' ? (a.queueId ? { kind: 'queue', queueId: a.queueId } : { kind: 'member', memberId: a.memberId }) : a.type === 'notify' ? (a.assignee ? { kind: 'assignee' } : { kind: 'members', memberIds: a.memberIds ?? [] }) : { kind: 'raise' }));
const fromRows = (rows: ActionRow[]): EscalationAction[] =>
  rows.map((r): EscalationAction => (r.kind === 'queue' ? { type: 'reassign', queueId: r.queueId } : r.kind === 'member' ? { type: 'reassign', memberId: r.memberId } : r.kind === 'assignee' ? { type: 'notify', assignee: true } : r.kind === 'members' ? { type: 'notify', memberIds: r.memberIds ?? [] } : { type: 'raise_priority' }));
const rowValid = (r: ActionRow) => (r.kind === 'queue' ? !!r.queueId : r.kind === 'member' ? !!r.memberId : r.kind === 'members' ? (r.memberIds?.length ?? 0) > 0 : true);

/** Create or edit an escalation rule: when it fires, which tickets, what it does. */
export function EscalationRuleSheet({ rule, open, onOpenChange, queues, members, onSave, disabled }: { rule: EscalationRule | null; open: boolean; onOpenChange: (o: boolean) => void; queues: Named[]; members: Member[]; onSave: (input: EscalationRuleInput) => Promise<void>; disabled?: boolean }) {
  const t = useTranslations('w24b.rules');
  const [name, setName] = useState('');
  const [onEvent, setOnEvent] = useState<'warning' | 'breach'>('warning');
  const [milestone, setMilestone] = useState<SlaMilestone | 'any'>('any');
  const [conds, setConds] = useState<Condition[]>([]);
  const [rows, setRows] = useState<ActionRow[]>([]);
  const [saving, setSaving] = useState(false);
  const advanced = rule ? criteriaToConditions(rule.criteria) === null : false;
  useEffect(() => {
    if (!open) return;
    setName(rule?.name ?? '');
    setOnEvent(rule?.onEvent ?? 'warning');
    setMilestone(rule?.milestone ?? 'any');
    setConds((rule && criteriaToConditions(rule.criteria)) || []);
    setRows(rule ? toRows(rule.actions) : [{ kind: 'assignee' }]);
  }, [open, rule]);
  const setRow = (i: number, r: ActionRow) => setRows((x) => x.map((y, j) => (j === i ? r : y)));
  const save = async () => {
    setSaving(true);
    try {
      await onSave({ name: name.trim(), onEvent, milestone: milestone === 'any' ? null : milestone, criteria: advanced && rule ? rule.criteria : conditionsToCriteria(conds), actions: fromRows(rows) });
      onOpenChange(false);
    } finally { setSaving(false); }
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={rule ? rule.name : t('escalation.new')} subtitle={t('escalation.sheetHint')} closeLabel={t('sheet.close')} className="!max-w-[480px]"
      footer={footer(t, () => onOpenChange(false), () => void save(), !disabled && !!name.trim() && rows.length > 0 && rows.every(rowValid), saving)}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('sheet.name')}>{(id) => <YouInput id={id} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Labelled label={t('escalation.fires')}>
            {(id) => <Select id={id} className={selectCls} value={onEvent} disabled={disabled} options={(['warning', 'breach'] as const).map((e) => ({ value: e, label: t(`escalation.on.${e}`) }))} onValueChange={(v) => setOnEvent(v as 'warning' | 'breach')} />}
          </Labelled>
          <Labelled label={t('escalation.milestone')}>
            {(id) => <Select id={id} className={selectCls} value={milestone} disabled={disabled} options={(['any', 'first_response', 'next_response', 'resolution'] as const).map((m) => ({ value: m, label: t(`escalation.milestones.${m}`) }))} onValueChange={(v) => setMilestone(v as SlaMilestone | 'any')} />}
          </Labelled>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{t('escalation.onlyFor')}</span>
          {advanced ? <p className="m-0 rounded-[10px] bg-surface-sunken px-3 py-2.5 text-[13px] text-slate">{t('sheet.advancedKept')}</p> : <ConditionsEditor value={conds} onChange={setConds} disabled={disabled} />}
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{t('escalation.then')}</span>
          {rows.map((r, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-[10px] bg-surface p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
              <div className="flex items-center gap-2">
                <Select aria-label={t('escalation.action')} className={`${selectCls} flex-1`} value={r.kind} disabled={disabled} options={KINDS.map((k) => ({ value: k, label: t(`escalation.kinds.${k}`) }))} onValueChange={(k) => setRow(i, { kind: k as ActionRow['kind'] })} />
                <button type="button" aria-label={t('escalation.removeAction')} disabled={disabled || rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="inline-flex size-8 flex-none items-center justify-center rounded-nav text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><TrashIcon size={16} aria-hidden /></button>
              </div>
              {r.kind === 'queue' && <Select aria-label={t('routing.sendTo')} className={selectCls} value={r.queueId ?? ''} placeholder={t('escalation.pickQueue')} disabled={disabled} options={queues.map((q) => ({ value: q.id, label: q.name }))} onValueChange={(v) => setRow(i, { ...r, queueId: v })} />}
              {r.kind === 'member' && <Select aria-label={t('escalation.pickMember')} className={selectCls} value={r.memberId ?? ''} placeholder={t('escalation.pickMember')} disabled={disabled} options={members.map((m) => ({ value: m.memberId, label: m.name }))} onValueChange={(v) => setRow(i, { ...r, memberId: v })} />}
              {r.kind === 'members' && (
                <div role="group" aria-label={t('escalation.kinds.members')} className="flex flex-wrap gap-1.5">
                  {members.map((m) => {
                    const on = r.memberIds?.includes(m.memberId) ?? false;
                    return (
                      <label key={m.memberId} className={`${on ? relChipOn : relChip} cursor-pointer`}>
                        <input type="checkbox" className="sr-only" checked={on} disabled={disabled} onChange={() => setRow(i, { ...r, memberIds: on ? (r.memberIds ?? []).filter((x) => x !== m.memberId) : [...(r.memberIds ?? []), m.memberId] })} />
                        {m.name}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          <button type="button" disabled={disabled} className={`${btnSecondary32} self-start`} onClick={() => setRows([...rows, { kind: 'raise' }])}><PlusIcon size={14} aria-hidden />{t('escalation.addAction')}</button>
        </div>
      </div>
    </Sheet>
  );
}
