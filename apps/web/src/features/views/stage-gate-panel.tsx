'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { CheckIcon, CloseIcon, IconButton, Modal, cn } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { ApiError } from '@/lib/api';
import { FieldInput } from '@/features/fields/field-input';
import { isEmptyValue } from '@/features/fields/field-display';

/** One thing a stage asks for before a deal may enter it. `field` (when set) is asked for inline and counts as done once its value is confirmed. */
export type GateItem = { id: string; label: string; detail?: string; field?: string };

export type GateState = { done: ReadonlySet<string>; remaining: GateItem[]; complete: boolean };

/** Pure: which items are done given the ticks and the (possibly edited) field values. Exported for tests. */
export function gateState(items: GateItem[], ticked: ReadonlySet<string>, values: Record<string, unknown>): GateState {
  const done = new Set<string>();
  // An item with a field is done once its value is confirmed (committed) and not empty; a plain item once it is ticked.
  for (const it of items) if (ticked.has(it.id) && (!it.field || !isEmptyValue(values[it.field]))) done.add(it.id);
  const remaining = items.filter((i) => !done.has(i.id));
  return { done, remaining, complete: items.length > 0 && remaining.length === 0 };
}

export type StageGatePanelProps = {
  open: boolean;
  onClose: () => void;
  /** The deal being moved and the move itself. */
  row: RecordRow | null;
  title: string;
  fromLabel: string;
  toLabel: string;
  items: GateItem[];
  fields: FieldMetadata[];
  /** Called once every item is done, with the values typed into inline fields. Resolves when the move was sent. */
  /** A rejected promise keeps the panel open and shows the server's reason (and the fields it names). */
  onComplete: (patch: Record<string, unknown>) => void | Promise<unknown>;
  /** Draws the form in place (inside a board column) instead of as a right-hand panel. */
  inline?: boolean;
};

/**
 * "Complete to move to Negotiation": the steps (and inline fields) a stage asks for, as a right-hand panel.
 * The deal moves by itself as soon as the last one is done.
 */
export function StageGatePanel({ open, onClose, row, title, fromLabel, toLabel, items, fields, onComplete, inline }: StageGatePanelProps) {
  const t = useTranslations('views');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [values, setValues] = useState<Record<string, unknown>>({});
  useEffect(() => {
    if (!open || !row) return;
    setTicked(new Set());
    setValues(Object.fromEntries(items.filter((i) => i.field).map((i) => [i.field!, row[i.field!]])));
  }, [open, row?.id]);
  const [failure, setFailure] = useState<{ detail: string; fields: string[] } | null>(null);
  const [sending, setSending] = useState(false);
  const state = useMemo(() => gateState(items, ticked, values), [items, ticked, values]);
  const send = () => {
    const patch = Object.fromEntries(items.filter((i) => i.field && JSON.stringify(values[i.field]) !== JSON.stringify(row?.[i.field])).map((i) => [i.field!, values[i.field!]]));
    setFailure(null);
    setSending(true);
    Promise.resolve(onComplete(patch))
      .catch((e: unknown) => setFailure({ detail: e instanceof Error ? e.message : String(e), fields: e instanceof ApiError ? e.errors.map((x) => x.field) : [] }))
      .finally(() => setSending(false));
  };
  useEffect(() => {
    if (open && state.complete) send();
  }, [open, state.complete]);

  const content = (
    <>
      <header className={cn('flex items-start gap-3 border-b border-ring', inline ? 'px-4 py-3' : 'px-6 py-5')}>
        <span className="flex flex-1 flex-col gap-1">
          <span className={cn('font-semibold', inline ? 'text-base' : 'text-lg')}>{t('gateTitle', { stage: toLabel })}</span>
          <span className="text-[13px] text-slate">{title} · {fromLabel} → {toLabel}</span>
        </span>
        <IconButton label={t('gateClose')} icon={<CloseIcon size={18} strokeWidth={1.9} />} onClick={onClose} />
      </header>
      <ul className={cn('flex flex-1 flex-col py-2', inline ? 'px-4' : 'px-6')} aria-label={t('gateSteps')}>
        {items.map((it) => {
          const done = state.done.has(it.id);
          const f = it.field ? fields.find((x) => x.apiName === it.field) : undefined;
          return (
            <li key={it.id} className="flex gap-3 border-b border-divider py-3">
              <button
                type="button" role="checkbox" aria-checked={done} aria-label={it.label} disabled={!!it.field}
                onClick={() => setTicked((s) => { const n = new Set(s); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; })}
                className={cn('flex size-5 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-focus', done ? 'bg-jade text-fg-on-primary' : 'shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]')}
              >
                {done && <CheckIcon size={12} strokeWidth={3} aria-hidden />}
              </button>
              <span className="flex flex-1 flex-col gap-2">
                <span className={cn('text-base', done ? 'font-medium text-slate' : 'font-semibold')}>{it.label}</span>
                {it.detail && <span className="text-[13px] text-slate">{it.detail}</span>}
                {f && !done && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-slate-strong">{f.label}</span>
                    <FieldInput field={f} value={values[f.apiName]} onCancel={() => undefined} onCommit={(v) => { setValues((s) => ({ ...s, [f.apiName]: v })); setTicked((s) => new Set(s).add(it.id)); }} />
                  </label>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {failure && (
        <div role="alert" className="flex flex-col gap-2 border-t border-ring px-6 py-4 text-[13px]">
          <span className="font-semibold text-danger">{t('gateRejected')}</span>
          <span className="text-slate-strong">{failure.detail}</span>
          {failure.fields.length > 0 && <span className="text-slate">{t('gateMissing', { fields: failure.fields.join(', ') })}</span>}
          <button type="button" onClick={send} disabled={sending} className="self-start rounded-md px-3 py-1.5 font-semibold text-jade outline-none focus-visible:ring-2 focus-visible:ring-focus">{t('gateRetry')}</button>
        </div>
      )}
    </>
  );
  if (inline) {
    return (
      <div role="group" aria-label={t('gateTitle', { stage: toLabel })} data-testid="inline-gate" className="flex flex-col rounded-[12px] bg-surface shadow-[0_0_0_2px_var(--k-jade)]">
        {content}
      </div>
    );
  }
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} label={t('gateTitle', { stage: toLabel })} className="!top-0 !right-0 !bottom-0 !left-auto flex leading-[normal] !w-[480px] !max-w-full !translate-x-0 flex-col !rounded-none overflow-auto">
      {content}
    </Modal>
  );
}
