import { toast } from '@kasuwa/ui';
import { ApiError, isPolicyGate } from '@/lib/api';

/**
 * TOAST HELPERS (thin layer over the kit's `toast`):
 *   notify.success('Saved');   notify.error(err);   // err may be an ApiError, Error or string
 */
/** Patterns 05: the last undoable action stays reachable with Cmd/Ctrl+Z for 30 s. */
const UNDO_WINDOW_MS = 30_000;
let lastUndo: { run: () => void | Promise<void>; at: number } | null = null;
export function runLastUndo(now = Date.now()): boolean {
  const u = lastUndo;
  if (!u || now - u.at > UNDO_WINDOW_MS) return false;
  lastUndo = null;
  void u.run();
  return true;
}

export const notify = {
  /** Result toast with an Undo link (6 s, paused on hover). Prefer this to a confirm dialog for anything that goes to Trash. */
  undoable: (title: string, undo: () => void | Promise<void>, undoLabel = 'Undo', description?: string) => {
    lastUndo = { run: undo, at: Date.now() };
    return toast({ title, description, action: { label: undoLabel, onClick: () => { lastUndo = null; void undo(); } } });
  },
  success: (title: string, description?: string) => toast({ title, description, variant: 'success' }),
  info: (title: string, description?: string) => toast({ title, description }),
  warning: (title: string, description?: string) => toast({ title, description, variant: 'warning' }),
  error: (err: unknown, fallbackTitle = 'Something went wrong') => {
    if (err instanceof ApiError && isPolicyGate(err)) return undefined;
    if (err instanceof ApiError) return toast({ title: err.title, description: err.detail, variant: 'error', duration: 8000 });
    if (err instanceof Error) return toast({ title: fallbackTitle, description: err.message, variant: 'error', duration: 8000 });
    return toast({ title: typeof err === 'string' ? err : fallbackTitle, variant: 'error', duration: 8000 });
  },
};
