import { newBlockId, type Block, type ColumnsBlock, type Design, type LeafBlock } from '@kasuwa/shared';

/** Where a block lives: the top level (`parent` null) or one column of a columns block. */
export type Loc = { parent: string | null; col: number };
export type Found = { block: Block; loc: Loc; index: number };

const listAt = (d: Design, loc: Loc): Block[] | LeafBlock[] | null => {
  if (loc.parent === null) return d.blocks;
  const p = d.blocks.find((b) => b.id === loc.parent);
  return p?.type === 'columns' ? (p.columns[loc.col] ?? null) : null;
};

export function findBlock(d: Design, id: string): Found | null {
  for (let i = 0; i < d.blocks.length; i++) {
    const b = d.blocks[i]!;
    if (b.id === id) return { block: b, loc: { parent: null, col: 0 }, index: i };
    if (b.type === 'columns') {
      for (let c = 0; c < b.columns.length; c++) {
        const j = b.columns[c]!.findIndex((x) => x.id === id);
        if (j !== -1) return { block: b.columns[c]![j]!, loc: { parent: b.id, col: c }, index: j };
      }
    }
  }
  return null;
}

const clone = (d: Design): Design => structuredClone(d);

/** A columns block cannot go inside a column. Returns null when the move or insert is not allowed. */
export function insertBlock(d: Design, block: Block, loc: Loc, index: number): Design | null {
  if (block.type === 'columns' && loc.parent !== null) return null;
  const out = clone(d);
  const list = listAt(out, loc) as Block[] | null;
  if (!list) return null;
  list.splice(Math.max(0, Math.min(index, list.length)), 0, block);
  return out;
}

export function removeBlock(d: Design, id: string): Design {
  const out = clone(d);
  const f = findBlock(out, id);
  if (!f) return d;
  (listAt(out, f.loc) as Block[]).splice(f.index, 1);
  return out;
}

/** Moves a block; `index` is where it should end up *after* it has been taken out of its old place. */
export function moveBlock(d: Design, id: string, loc: Loc, index: number): Design | null {
  const f = findBlock(d, id);
  if (!f) return null;
  if (f.block.type === 'columns' && loc.parent !== null) return null;
  if (loc.parent === id) return null; // into itself
  return insertBlock(removeBlock(d, id), f.block, loc, index);
}

export function updateBlock<T extends Block>(d: Design, id: string, patch: Partial<T>): Design {
  const out = clone(d);
  const f = findBlock(out, id);
  if (!f) return d;
  Object.assign(f.block, patch);
  return out;
}

/** A copy with fresh ids (including blocks inside columns). */
export function withNewIds(b: Block): Block {
  const c = structuredClone(b);
  c.id = newBlockId();
  if (c.type === 'columns') for (const col of (c as ColumnsBlock).columns) for (const x of col) x.id = newBlockId();
  return c;
}

export function duplicateBlock(d: Design, id: string): { design: Design; newId: string } | null {
  const f = findBlock(d, id);
  if (!f) return null;
  const copy = withNewIds(f.block);
  const next = insertBlock(d, copy, f.loc, f.index + 1);
  return next ? { design: next, newId: copy.id } : null;
}

/** Up (-1) or down (+1) within the same list. */
export function nudgeBlock(d: Design, id: string, dir: -1 | 1): Design {
  const f = findBlock(d, id);
  if (!f) return d;
  const to = f.index + dir;
  const len = (listAt(d, f.loc) as Block[]).length;
  if (to < 0 || to >= len) return d;
  return moveBlock(d, id, f.loc, to) ?? d;
}

export const isEmptyDesign = (d: Design): boolean => d.blocks.length === 0;

export const hexOk = (v: string): boolean => /^#[0-9a-fA-F]{6}$/.test(v);

/** Where a block added by click goes: the end, but above a closing footer so the unsubscribe line stays last. */
export function appendIndex(d: Design): number {
  const last = d.blocks[d.blocks.length - 1];
  return last?.type === 'footer' ? d.blocks.length - 1 : d.blocks.length;
}
