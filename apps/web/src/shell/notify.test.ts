import { describe, expect, it, vi } from 'vitest';
import { notify, runLastUndo } from './notify';

describe('undo window', () => {
  it('runs the last undoable action once within 30 s', () => {
    const undo = vi.fn();
    notify.undoable('Deal deleted', undo);
    expect(runLastUndo(Date.now() + 10_000)).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(runLastUndo()).toBe(false);
  });

  it('ignores the shortcut after 30 s', () => {
    const undo = vi.fn();
    notify.undoable('Deal deleted', undo);
    expect(runLastUndo(Date.now() + 31_000)).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });
});
