export type Grid = { x: number; y: number; w: number; h: number };
export const COLS = 12;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Converts a pointer delta in pixels into grid cells and returns the moved item, kept inside the columns. */
export function moveBy(g: Grid, dxPx: number, dyPx: number, cellW: number, cellH: number): Grid {
  return { ...g, x: clamp(g.x + Math.round(dxPx / cellW), 0, COLS - g.w), y: Math.max(0, g.y + Math.round(dyPx / cellH)) };
}

export function resizeBy(g: Grid, dxPx: number, dyPx: number, cellW: number, cellH: number): Grid {
  return { ...g, w: clamp(g.w + Math.round(dxPx / cellW), 1, COLS - g.x), h: clamp(g.h + Math.round(dyPx / cellH), 1, 40) };
}

const overlap = (a: Grid, b: Grid) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Pushes items down until nothing overlaps; the item being edited keeps its place. Stable and deterministic. */
export function resolveCollisions<T extends { id: string; grid: Grid }>(items: T[], pinnedId?: string): T[] {
  const out = items.map((i) => ({ ...i, grid: { ...i.grid } }));
  const order = [...out].sort((a, b) => (a.id === pinnedId ? -1 : b.id === pinnedId ? 1 : a.grid.y - b.grid.y || a.grid.x - b.grid.x));
  const placed: T[] = [];
  for (const it of order) {
    while (placed.some((p) => overlap(p.grid, it.grid))) it.grid.y += 1;
    placed.push(it);
  }
  return out;
}

/** Next free slot for a new widget of size w x h: below everything else. */
export function nextSlot(items: { grid: Grid }[], w = 4, h = 3): Grid {
  const bottom = items.reduce((m, i) => Math.max(m, i.grid.y + i.grid.h), 0);
  return { x: 0, y: bottom, w, h };
}
