export type Pick = 'mine' | 'theirs';
export type FieldDiff = { field: string; mine: unknown; theirs: unknown };

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Fields my queued edit changes whose server value now differs. Fields that already match need no decision. */
export function diffFields(mine: Record<string, unknown>, theirs: Record<string, unknown>): FieldDiff[] {
  return Object.keys(mine)
    .filter((k) => !same(mine[k], theirs[k]))
    .map((field) => ({ field, mine: mine[field], theirs: theirs[field] }));
}

/** The body to resend: only the fields where I chose mine. Empty means everything was taken from the server. */
export function resolvedBody(diffs: FieldDiff[], picks: Record<string, Pick>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of diffs) if ((picks[d.field] ?? 'mine') === 'mine') out[d.field] = d.mine;
  return out;
}

export const showValue = (v: unknown): string => (v === null || v === undefined || v === '' ? '' : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v));

/** "closeDate" -> "Close date" */
export const fieldLabel = (k: string): string => {
  const s = k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
