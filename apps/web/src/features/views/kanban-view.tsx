'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, CheckIcon, cn, DropdownMenu, EmptyState, IconButton, Input, LockIcon, MoreIcon, PlusIcon } from '@kasuwa/ui';
import { compactMoney } from '@/features/fields/field-display';
import { DealCard } from './deal-card';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { renderValue } from '@/features/objects/render-value';
import { EMPTY_GROUP, groupRows, groupValue } from './grouping';
import type { ColumnTotals } from './data';
import { dropPosition, numericValueOf, sortByPosition, stageShares, wipState } from './kanban-math';
import { useLabFlag } from '@/features/settings/lab/use-lab-flag';
import type { ViewSettings } from './model';

export type KanbanViewProps = {
  /** The object's apiName: opportunities draw deal cards and stage headers. */
  object?: string;
  /** Stage option value -> number of checklist steps the stage asks for before a deal can enter it (shows a lock). */
  gates?: ReadonlyMap<string, number>;
  /** USD per 1 unit of the deal currency's counterpart: when set, deal cards show an approximate US$ line. */
  usdRate?: number | null;
  fields: FieldMetadata[];
  settings: ViewSettings;
  rows: RecordRow[];
  /** Fields shown on each card besides the title (first visible columns). */
  cardFields: FieldMetadata[];
  titleField?: FieldMetadata;
  hidden?: string[];
  /** `position` is set when the board is ordered by record position and the card landed at a specific place in the column. */
  onMove: (row: RecordRow, field: string, value: string | null, position?: number) => void;
  /** Server-side per-column count and aggregate (over all matching records). Falls back to the loaded rows. */
  totals?: ColumnTotals;
  onOpenRecord: (row: RecordRow) => void;
  onEndReached?: () => void;
  loading?: boolean;
  /** Shows a "+ New" card at the foot of each column. Resolves true when the card was created (or handed to the form). */
  canCreate?: boolean;
  onCreateCard?: (field: string, value: string | null, title: string) => Promise<boolean>;
  /** Open the composer in the first column (the toolbar's "+ Create"); `onComposeClose` fires when it closes. */
  autoCompose?: boolean;
  onComposeClose?: () => void;
  /** A form drawn at the top of one column (the stage-gate form for a card just dropped there). */
  inlineSlot?: { column: string; node: ReactNode } | null;
};

/** A new card with a focused title field. Enter saves into this column, Esc cancels. */
function NewCard({ onSubmit, onCancel }: { onSubmit: (title: string) => Promise<boolean>; onCancel: () => void }) {
  const t = useTranslations('views');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await onSubmit(text);
    setBusy(false);
    if (ok) onCancel();
  };
  return (
    <li className="rounded-md border border-primary bg-surface p-2 shadow-sm" data-testid="new-card">
      <Input
        ref={ref}
        aria-label={t('kanbanNewCardTitle')}
        placeholder={t('kanbanNewCardPlaceholder')}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { if (!text.trim() && !busy) onCancel(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void submit(); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
        }}
      />
    </li>
  );
}

export function KanbanView({ object, gates, usdRate, fields, settings, rows, cardFields, titleField, hidden, onMove, onOpenRecord, onEndReached, totals, canCreate, onCreateCard, autoCompose, onComposeClose, inlineSlot }: KanbanViewProps) {
  const t = useTranslations('views');
  const fmt = useFormat();
  const groupField = fields.find((f) => f.apiName === settings.kanbanField);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [composer, setComposer] = useState<string | null>(null);
  const wipOn = useLabFlag('kanban-wip-limits');

  const groups = useMemo(
    () => groupRows(rows, groupField, { hideEmpty: settings.hideEmptyGroups, hidden }).map((g) => ({ ...g, rows: sortByPosition(g.rows) })),
    [rows, groupField, settings.hideEmptyGroups, hidden],
  );
  const firstKey = groups[0]?.key;
  useEffect(() => { if (autoCompose && firstKey !== undefined) setComposer((c) => c ?? firstKey); }, [autoCompose, firstKey]);
  const closeComposer = () => { setComposer(null); onComposeClose?.(); };
  const aggField = settings.kanbanAggregate?.field ? fields.find((f) => f.apiName === settings.kanbanAggregate!.field) : undefined;

  if (!groupField) return <EmptyState title={t('kanbanNeedsField')} description={t('kanbanNeedsFieldHint')} />;

  const drop = (key: string, beforeId: string | null = null) => {
    const row = rows.find((r) => r.id === dragId);
    setDragId(null);
    setOver(null);
    if (!row) return;
    const column = groups.find((g) => g.key === key)?.rows ?? [];
    const position = dropPosition(column, row.id, beforeId);
    const sameColumn = groupValue(key) === (row[groupField.apiName] ?? null);
    if (sameColumn) {
      // Reordering inside a column only makes sense when cards carry positions, and not when dropped where it already is.
      if (position === undefined || beforeId === row.id) return;
      const i = column.findIndex((r) => r.id === row.id);
      const neighbour = beforeId ? column.findIndex((r) => r.id === beforeId) : column.length;
      if (neighbour === i + 1) return;
    }
    if (position === undefined) onMove(row, groupField.apiName, groupValue(key));
    else onMove(row, groupField.apiName, groupValue(key), position);
  };

  const columnTotal = (rs: RecordRow[]) => {
    const agg = settings.kanbanAggregate;
    if (!agg || !aggField) return null;
    const nums = rs.map((r) => numericValueOf(r[aggField.apiName])).filter((n): n is number => n !== null);
    if (agg.op === 'sum') return nums.reduce((a, b) => a + b, 0);
    if (agg.op === 'avg') return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
    if (agg.op === 'min') return nums.length ? Math.min(...nums) : null;
    if (agg.op === 'max') return nums.length ? Math.max(...nums) : null;
    return null;
  };

  const deals = object === 'opportunity';
  const optionOf = (key: string) => groupField.options?.find((o) => o.value === key);
  const isWonColumn = (key: string) => deals && (key === 'WON' || optionOf(key)?.probability === 100);
  const money = (n: number) => compactMoney({ amountMinor: String(Math.round(n)), currencyCode: fmt.currency }, fmt.money);
  const titleOf = (r: RecordRow) => (titleField ? renderValue(titleField, r[titleField.apiName], fmt) : r.id);
  // Deal cards need the title as plain text.
  const titleString = (r: RecordRow) => {
    const v = titleField ? r[titleField.apiName] : undefined;
    if (v && typeof v === 'object') return [(v as { firstName?: string }).firstName, (v as { lastName?: string }).lastName].filter(Boolean).join(' ');
    return typeof v === 'string' || typeof v === 'number' ? String(v) : r.id;
  };

  const shareCols = groups.map((g) => {
    const s = totals?.get(g.key === EMPTY_GROUP ? null : g.key);
    return { key: g.key, label: g.key === EMPTY_GROUP ? t('noValue') : g.label, count: s ? s.count : g.rows.length, total: s ? s.total : columnTotal(g.rows) };
  });
  const share = deals ? stageShares(shareCols) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
    {inlineSlot && !groups.some((g) => g.key === inlineSlot.column) ? <div>{inlineSlot.node}</div> : null}
    {share && share.shares.some((x) => x.pct > 0) ? (
      <div className="flex flex-col gap-2" data-testid="stage-share">
        <div role="img" aria-label={t(share.by === 'value' ? 'shareByValue' : 'shareByCount')} className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-divider">
          {share.shares.filter((x) => x.pct > 0).map((x, i) => (
            <span key={x.key} title={`${x.label} ${x.pct}%`} style={{ width: `${x.pct}%`, opacity: isWonColumn(x.key) ? 1 : Math.max(0.3, 0.85 - i * 0.12) }} className={cn('block h-full', isWonColumn(x.key) ? 'bg-jade-text' : 'bg-jade')} />
          ))}
        </div>
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[12px] text-slate">
          {share.shares.map((x) => <li key={x.key} className="tabular-nums"><span className="font-medium text-slate-strong">{x.label}</span> {x.pct}%</li>)}
        </ul>
      </div>
    ) : null}
    <div className="flex min-h-0 flex-1 items-start gap-3 overflow-auto" role="list" aria-label={t('kanbanBoard')} onScroll={(e) => {
      const el = e.currentTarget;
      if (el.scrollWidth - el.scrollLeft - el.clientWidth < 200 || el.scrollHeight - el.scrollTop - el.clientHeight < 200) onEndReached?.();
    }}>
      {groups.map((g) => {
        const server = totals?.get(g.key === EMPTY_GROUP ? null : g.key);
        const total = server ? server.total : columnTotal(g.rows);
        const count = server ? server.count : g.rows.length;
        const opt = optionOf(g.key);
        const prob = deals && typeof opt?.probability === 'number' ? opt.probability : null;
        const gate = gates?.get(g.key) ?? 0;
        const won = isWonColumn(g.key);
        const limit = wipOn && !won ? settings.kanbanWipLimits?.[g.key] : undefined;
        const wip = wipState(count, limit);
        const name = g.key === EMPTY_GROUP ? t('noValue') : g.label;
        return (
          <section
            key={g.key}
            role="listitem"
            aria-label={name}
            data-testid={`column-${g.key}`}
            className={cn(
              'group/col flex flex-col gap-3 rounded-card p-3 transition-colors duration-[var(--k-dur-component)]',
              won ? 'w-40 flex-none shadow-[inset_0_0_0_1px_var(--k-ring)]' : 'min-w-[200px] flex-1 bg-surface-sunken shadow-[inset_0_0_0_1px_var(--k-ring)]',
              wip === 'over' && 'shadow-[inset_0_0_0_1.5px_var(--k-danger)]',
              over === g.key && 'bg-jade-tint shadow-[inset_0_0_0_1px_var(--k-jade)]',
            )}
            data-wip={wip === 'none' ? undefined : wip}
            onDragOver={(e) => { e.preventDefault(); setOver(g.key); }}
            onDragLeave={() => setOver((o) => (o === g.key ? null : o))}
            onDrop={(e) => { e.preventDefault(); drop(g.key); }}
          >
            <header className="flex flex-col gap-1 px-1">
              <span className="flex items-center gap-1.5 text-base font-semibold">
                {name}
                {gate > 0 && <LockIcon size={12} strokeWidth={2} aria-label={t('stageGate', { count: gate })} className="shrink-0 text-slate" />}
                <span className="font-medium text-slate tabular-nums">{limit ? <span aria-label={t('wipCount', { count, limit })}>{count} / {limit}</span> : count}</span>
                {wip === 'over' && <span className="inline-flex h-[20px] items-center rounded-[3px] bg-status-critical-tint px-1.5 text-[12px] font-semibold text-status-critical-text">{t('wipOver', { extra: count - limit! })}</span>}
                {wip === 'full' && <span className="inline-flex h-[20px] items-center rounded-[3px] bg-tag-champagne px-1.5 text-[12px] font-semibold text-tag-champagne-fg">{t('wipFull')}</span>}
                <span className="flex-1" />
                {prob !== null && !won && <span className="text-sm font-medium text-slate tabular-nums">{prob}%</span>}
              </span>
              {won && total !== null && aggField ? (
                <span className="text-[13px] font-semibold tabular-nums" data-testid={`total-${g.key}`}>{t('wonTotal', { amount: money(total) })}</span>
              ) : total !== null && aggField ? (
                <span className="flex items-baseline gap-2 text-[13px] tabular-nums" data-testid={`total-${g.key}`}>
                  <span className="font-semibold">{aggField.type === 'CURRENCY' ? (deals ? money(total) : fmt.money({ amountMinor: String(Math.round(total)), currencyCode: fmt.currency })) : fmt.number(total)}</span>
                  {prob !== null && prob > 0 && aggField.type === 'CURRENCY' && <span className="text-slate">{t('weighted', { amount: money((total * prob) / 100) })}</span>}
                </span>
              ) : null}
              {prob !== null && !won && (
                <span aria-hidden className="mt-0.5 h-[3px] rounded-[2px] bg-divider"><span className="block h-full rounded-[2px] bg-jade" style={{ width: `${prob}%` }} /></span>
              )}
            </header>
            {won ? (
              <div className="flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-[12px] p-3 text-center text-[13px] leading-[1.5] text-slate shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]">
                <CheckIcon size={18} strokeWidth={2.2} aria-hidden className="text-jade-text" />
                {t('wonDrop')}
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {inlineSlot && inlineSlot.column === g.key ? <li>{inlineSlot.node}</li> : null}
                {g.rows.map((r) => (
                  <li
                    key={r.id}
                    draggable
                    data-testid={`card-${r.id}`}
                    onDragStart={(e) => { setDragId(r.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.id); }}
                    onDragEnd={() => { setDragId(null); setOver(null); }}
                    onDragOver={(e) => { if (dragId && dragId !== r.id) { e.preventDefault(); e.stopPropagation(); setOver(g.key); } }}
                    onDrop={(e) => { if (!dragId || dragId === r.id) return; e.preventDefault(); e.stopPropagation(); drop(g.key, r.id); }}
                    className={cn('group relative rounded-[12px] p-3', dragId === r.id ? 'border border-dashed border-ring-control bg-transparent [&>*]:invisible' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring)] hover:shadow-[0_0_0_1px_var(--k-ring-control)]')}
                  >
                    {deals ? (
                      <DealCard row={r} fields={fields} titleText={titleString(r)} usdRate={usdRate} onOpen={() => onOpenRecord(r)} />
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-1">
                          <button type="button" data-record-id={r.id} className="min-w-0 truncate text-left text-base leading-[1.35] font-semibold hover:underline" onClick={() => onOpenRecord(r)}>{titleOf(r)}</button>
                        </div>
                        <dl className="mt-1.5 flex flex-col gap-1 text-sm text-slate">
                          {cardFields.map((f) => (
                            <div key={f.id} className="flex gap-1.5"><dt className="sr-only">{f.label}</dt><dd className="truncate">{renderValue(f, r[f.apiName], fmt)}</dd></div>
                          ))}
                        </dl>
                      </>
                    )}
                    <div className="absolute top-2 right-2">
                      <DropdownMenu
                        align="end"
                        trigger={<IconButton label={t('moveCard')} variant="ghost" size="sm" className="opacity-0 focus:opacity-100 group-hover:opacity-100" icon={<MoreIcon size={14} />} />}
                        items={[
                          ...(g.rows.length > 1 && g.rows.some((x) => typeof x.position === 'number')
                            ? [
                                { label: t('moveTop'), disabled: g.rows[0]!.id === r.id, onSelect: () => { const p = dropPosition(g.rows, r.id, g.rows.find((x) => x.id !== r.id)!.id); if (p !== undefined) onMove(r, groupField.apiName, groupValue(g.key), p); } },
                                { label: t('moveBottom'), disabled: g.rows[g.rows.length - 1]!.id === r.id, onSelect: () => { const p = dropPosition(g.rows, r.id, null); if (p !== undefined) onMove(r, groupField.apiName, groupValue(g.key), p); } },
                              ]
                            : []),
                          ...groups.filter((x) => x.key !== g.key).map((x) => ({
                            label: t('moveTo', { column: x.key === EMPTY_GROUP ? t('noValue') : x.label }),
                            onSelect: () => onMove(r, groupField.apiName, groupValue(x.key)),
                          })),
                        ]}
                      />
                    </div>
                  </li>
                ))}
                {composer === g.key && onCreateCard && (
                  <NewCard onSubmit={(title) => onCreateCard(groupField.apiName, groupValue(g.key), title)} onCancel={closeComposer} />
                )}
              </ul>
            )}
            {!won && canCreate && onCreateCard && composer !== g.key && (
              <Button size="sm" variant="ghost" className="justify-start opacity-0 transition-opacity group-hover/col:opacity-100 focus-visible:opacity-100" leftIcon={<PlusIcon size={14} />} onClick={() => setComposer(g.key)}>
                {t('kanbanAddCard')}
              </Button>
            )}
          </section>
        );
      })}
    </div>
    </div>
  );
}
