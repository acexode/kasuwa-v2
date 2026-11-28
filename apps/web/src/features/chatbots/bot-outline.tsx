'use client';

import { useTranslations } from 'next-intl';
import { Fragment, type ReactNode } from 'react';
import { AskAiIcon, ConditionIcon, ConversationsIcon, DropdownMenu, EditPencilIcon, ListIcon, PlusIcon, QueuesIcon, SmsIcon, StopIcon, TriggerIcon, type IconComponent } from '@kasuwa/ui';
import { BranchLabel, Connector } from '@/features/workflows/workflow-canvas';
import { CodeChip } from '@/features/workflows/flow-parts';
import { NODE_TYPES, type BotNode, type Flow, type NodeType, type Slot } from './flow-model';

const ICONS: Record<string, IconComponent> = {
  message: SmsIcon, question: ConversationsIcon, buttons: ListIcon, condition: ConditionIcon, set_field: EditPencilIcon, handoff: QueuesIcon, ai_answer: AskAiIcon, end: StopIcon,
};

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

type Ctx = { flow: Flow; selected: string | null; readOnly?: boolean; onSelect: (id: string) => void; onInsert: (type: NodeType, at: Slot) => void; t: ReturnType<typeof useTranslations> };

function Insert({ at, ctx, h = 30 }: { at: Slot; ctx: Ctx; h?: number }) {
  const { t, readOnly, onInsert } = ctx;
  return (
    <Connector h={h}>
      {!readOnly && (
        <DropdownMenu
          align="center"
          items={NODE_TYPES.map((n) => ({ label: t(`node.${n}`), onSelect: () => onInsert(n, at) }))}
          trigger={<button type="button" aria-label={t('designer.insert')} className="relative z-[1] flex size-5 items-center justify-center rounded-[5px] border border-ring-control bg-surface p-0 text-slate hover:bg-surface-sunken"><PlusIcon size={11} strokeWidth={2.4} /></button>}
        />
      )}
    </Connector>
  );
}

function summary(n: BotNode, t: Ctx['t']): ReactNode {
  if (n.type === 'buttons') return t('designer.menuOptions', { list: ((n.buttons as { title: string }[]) ?? []).map((b) => b.title).join(' · ') });
  if (n.type === 'question') return <>{t('designer.savedAs')} <CodeChip>{String(n.variable ?? '')}</CodeChip>{n.validate ? ` · ${String(n.validate)}` : ''}</>;
  if (n.type === 'set_field') return <><CodeChip>{String(n.field ?? '')}</CodeChip> = {String(n.value ?? '')}</>;
  if (n.type === 'ai_answer') return t('designer.maxTurns', { n: Number(n.maxTurns ?? 0) });
  return null;
}

function Card({ node, ctx }: { node: BotNode; ctx: Ctx }) {
  const { t, selected, onSelect } = ctx;
  const on = selected === node.id;
  const Ico = ICONS[node.type] ?? SmsIcon;
  const text = typeof node.text === 'string' ? node.text : '';
  if (node.type === 'condition') {
    return (
      <div className="flex justify-center">
        <button type="button" data-testid={`bot-node-${node.id}`} aria-pressed={on} onClick={() => onSelect(node.id)} className={`relative z-[1] inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-[5px] text-[12.5px] text-ink ${on ? 'bg-primary-subtle shadow-[0_0_0_1px_var(--k-jade)]' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring-control)]'}`}>
          <ConditionIcon size={13} strokeWidth={2} />{t('designer.basedOn')} <CodeChip>{String(node.variable ?? '')}</CodeChip>
        </button>
      </div>
    );
  }
  const sum = summary(node, t);
  return (
    <div
      role="button" tabIndex={0} aria-pressed={on} data-testid={`bot-node-${node.id}`} onClick={() => onSelect(node.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(node.id); } }}
      className={`relative z-[1] flex min-h-[60px] w-full cursor-pointer items-center gap-2.5 rounded-[4px] px-3 py-2.5 ${on ? 'bg-primary-subtle shadow-[inset_3px_0_0_var(--k-jade),0_0_0_1px_var(--k-jade)]' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}
    >
      <span className="flex size-[30px] flex-none items-center justify-center rounded-[6px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><Ico size={15} strokeWidth={2} /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[10.5px] font-semibold tracking-[0.08em] text-slate uppercase">{t(`node.${node.type}`)}</span>
        <span className="text-[13.5px] leading-[1.3] font-semibold">{text ? clip(text, 70) : t(`node.${node.type}`)}</span>
        {sum && <span className="text-[12.5px] leading-[1.6] text-slate-strong">{sum}</span>}
      </span>
    </div>
  );
}

function Chain({ id, at, ctx, path = [], lead }: { id: string | undefined; at: Slot; ctx: Ctx; path?: string[]; lead?: boolean }) {
  const { flow, t } = ctx;
  const node = id ? flow.nodes.find((n) => n.id === id) : undefined;
  if (!node) return <Insert at={at} ctx={ctx} h={30} />;
  if (path.includes(node.id)) {
    return <><Connector h={22} /><div className="flex justify-center"><span className="relative z-[1] rounded-full bg-surface px-2.5 py-[3px] text-xs text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">↪ {clip(String(node.text ?? node.id), 40)}</span></div></>;
  }
  const here = [...path, node.id];
  const cols = node.type === 'buttons'
    ? ((node.buttons as { id: string; title: string; next?: string }[]) ?? []).map((b) => ({ label: b.title, at: { from: node.id, slot: 'button' as const, key: b.id }, to: b.next }))
    : node.type === 'condition'
      ? [...((node.rules as { op: string; value?: string; next?: string }[]) ?? []).map((r, i) => ({ label: `${r.op} ${r.value ?? ''}`.trim(), at: { from: node.id, slot: 'rule' as const, key: i }, to: r.next })), { label: t('designer.otherwise'), at: { from: node.id, slot: 'else' as const }, to: node.else as string | undefined }]
      : null;
  return (
    <>
      <Insert at={at} ctx={ctx} h={lead ? 26 : 30} />
      <Card node={node} ctx={ctx} />
      {cols ? (
        <>
          <Connector h={16} />
          <div className="relative h-[1.5px] bg-text-disabled" style={{ margin: `0 calc((100% - ${(cols.length - 1) * 20}px) / ${cols.length * 2})` }} />
          <div className="grid gap-5" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
            {cols.map((c, i) => (
              <div key={i} className="flex min-w-0 flex-col items-stretch">
                <Connector h={18} />
                <BranchLabel>{c.label}</BranchLabel>
                <Chain id={c.to} at={c.at} ctx={ctx} path={here} lead />
              </div>
            ))}
          </div>
        </>
      ) : node.type === 'handoff' || node.type === 'end' ? null : (
        <Chain id={node.next as string | undefined} at={{ from: node.id, slot: 'next' }} ctx={ctx} path={here} />
      )}
    </>
  );
}

/** The bot as a top-to-bottom outline, like the workflow builder: menus and conditions fan out into columns. */
export function BotOutline({ flow, selected, onSelect, onInsert, readOnly }: { flow: Flow; selected: string | null; onSelect: (id: string) => void; onInsert: (type: NodeType, at: Slot) => void; readOnly?: boolean }) {
  const t = useTranslations('chatbots');
  const ctx: Ctx = { flow, selected, readOnly, onSelect, onInsert, t };
  return (
    <div className="h-full min-h-96 w-full overflow-auto px-6 pt-7 pb-10" style={{ backgroundColor: 'var(--k-canvas)', backgroundImage: 'radial-gradient(var(--k-ring-control) 1px, transparent 1.2px)', backgroundSize: '16px 16px' }} data-testid="bot-outline">
      <div className="mx-auto flex max-w-[720px] flex-col">
        <div className="relative z-[1] flex min-h-[60px] w-full items-center gap-2.5 rounded-[4px] bg-surface px-3 py-2.5 shadow-[0_0_0_1px_var(--k-ring-control)]">
          <span className="flex size-[30px] flex-none items-center justify-center rounded-[6px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><TriggerIcon size={15} strokeWidth={2} /></span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[10.5px] font-semibold tracking-[0.08em] text-slate uppercase">{t('designer.trigger')}</span>
            <span className="text-[13.5px] leading-[1.3] font-semibold">{t('designer.triggerTitle')}</span>
          </span>
        </div>
        <Fragment><Chain id={flow.start ?? undefined} at={{ from: null, slot: 'next' }} ctx={ctx} /></Fragment>
      </div>
    </div>
  );
}
