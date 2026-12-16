import { describe, expect, it } from 'vitest';
import { emptyDesign, newBlock, type Design } from '@kasuwa/shared';
import { appendIndex, duplicateBlock, findBlock, insertBlock, moveBlock, nudgeBlock, removeBlock, updateBlock } from './model';

const mk = (): { d: Design; ids: string[]; cols: string } => {
  const a = newBlock('text');
  const b = newBlock('button');
  const cols = newBlock('columns');
  const d = { ...emptyDesign(), blocks: [a, cols, b] };
  return { d, ids: [a.id, b.id], cols: cols.id };
};

describe('designer model', () => {
  it('inserts at a position, into a column, and refuses columns inside columns', () => {
    const { d, cols } = mk();
    const t = newBlock('divider');
    const top = insertBlock(d, t, { parent: null, col: 0 }, 1)!;
    expect(top.blocks.map((b) => b.type)).toEqual(['text', 'divider', 'columns', 'button']);
    const inCol = insertBlock(d, t, { parent: cols, col: 1 }, 0)!;
    expect(findBlock(inCol, t.id)!.loc).toEqual({ parent: cols, col: 1 });
    expect(insertBlock(d, newBlock('columns'), { parent: cols, col: 0 }, 0)).toBeNull();
  });
  it('moves between the top level and a column, and keeps the order right when moving down', () => {
    const { d, ids, cols } = mk();
    const into = moveBlock(d, ids[0]!, { parent: cols, col: 0 }, 0)!;
    expect(into.blocks.map((b) => b.type)).toEqual(['columns', 'button']);
    expect(findBlock(into, ids[0]!)!.loc.parent).toBe(cols);
    const down = moveBlock(d, ids[0]!, { parent: null, col: 0 }, 2)!;
    expect(down.blocks.map((b) => b.id)).toEqual([d.blocks[1]!.id, d.blocks[2]!.id, ids[0]]);
    expect(moveBlock(d, cols, { parent: cols, col: 0 }, 0)).toBeNull();
  });
  it('removes, updates and nudges without mutating the input', () => {
    const { d, ids } = mk();
    const before = JSON.stringify(d);
    expect(removeBlock(d, ids[1]!).blocks).toHaveLength(2);
    expect((findBlock(updateBlock(d, ids[1]!, { label: 'Go' } as never), ids[1]!)!.block as { label: string }).label).toBe('Go');
    expect(nudgeBlock(d, ids[0]!, -1)).toBe(d);
    expect(nudgeBlock(d, ids[0]!, 1).blocks[1]!.id).toBe(ids[0]);
    expect(JSON.stringify(d)).toBe(before);
  });
  it('duplicates with new ids next to the original', () => {
    const { d, ids } = mk();
    const r = duplicateBlock(d, ids[0]!)!;
    expect(r.design.blocks).toHaveLength(4);
    expect(r.design.blocks[1]!.id).toBe(r.newId);
    expect(r.newId).not.toBe(ids[0]);
  });
});

describe('appendIndex', () => {
  it('stays above a closing footer', () => {
    const d = emptyDesign();
    d.blocks = [newBlock('text'), newBlock('footer')];
    expect(appendIndex(d)).toBe(1);
    d.blocks = [newBlock('text')];
    expect(appendIndex(d)).toBe(1);
  });
});
