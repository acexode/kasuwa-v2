/** Numeric value of a cell for column totals. Money is `{amountMinor}` (minor units), numbers may arrive as strings. */
export function numericValueOf(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object' && 'amountMinor' in (v as object)) return numericValueOf((v as { amountMinor: unknown }).amountMinor);
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const posOf = (r: object): number | null => { const p = (r as { position?: unknown }).position; return typeof p === 'number' && Number.isFinite(p) ? p : null; };

/** Stable sort by record `position` (rows without one keep their relative order, after positioned rows). */
export function sortByPosition<T extends object>(rows: T[]): T[] {
  if (!rows.some((r) => posOf(r) !== null)) return rows;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (posOf(a.r) ?? Infinity) - (posOf(b.r) ?? Infinity) || a.i - b.i)
    .map((x) => x.r);
}

/** A position strictly between two neighbours (either may be missing). */
export function positionBetween(prev: number | null, next: number | null): number {
  if (prev !== null && next !== null) return (prev + next) / 2;
  if (prev !== null) return prev + 1;
  if (next !== null) return next - 1;
  return 1;
}

/**
 * Position for a card dropped into a column. `column` is the target column's rows in display order (the dragged card
 * may be among them); `beforeId` is the card it was dropped onto (null = end of column). Returns undefined when the rows
 * carry no positions at all, so the caller only changes the group value.
 */
export function dropPosition(column: { id: string; position?: unknown }[], draggedId: string, beforeId: string | null): number | undefined {
  const others = column.filter((r) => r.id !== draggedId);
  if (!others.some((r) => posOf(r) !== null)) return undefined;
  const idx = beforeId ? others.findIndex((r) => r.id === beforeId) : others.length;
  const at = idx < 0 ? others.length : idx;
  return positionBetween(at > 0 ? posOf(others[at - 1]!) : null, at < others.length ? posOf(others[at]!) : null);
}

export type WipState = 'none' | 'ok' | 'full' | 'over';

/** Where a column stands against its work-in-progress limit: `full` at the limit, `over` above it. */
export function wipState(count: number, limit: number | undefined): WipState {
  if (!limit || limit < 1) return 'none';
  return count > limit ? 'over' : count === limit ? 'full' : 'ok';
}

/** The limits map with one column's limit set (or cleared for an empty or invalid value). Pure. */
export function withWipLimit(limits: Record<string, number> | undefined, column: string, raw: string): Record<string, number> | undefined {
  const n = Number(raw);
  const next = { ...limits };
  if (raw.trim() !== '' && Number.isInteger(n) && n >= 1) next[column] = n;
  else delete next[column];
  return Object.keys(next).length ? next : undefined;
}
