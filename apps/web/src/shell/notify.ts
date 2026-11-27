import { toast } from '@kasuwa/ui';
import { ApiError } from '@/lib/api';

/**
 * TOAST HELPERS (thin layer over the kit's `toast`):
 *   notify.success('Saved');   notify.error(err);   // err may be an ApiError, Error or string
 */
export const notify = {
  success: (title: string, description?: string) => toast({ title, description, variant: 'success' }),
  info: (title: string, description?: string) => toast({ title, description }),
  warning: (title: string, description?: string) => toast({ title, description, variant: 'warning' }),
  error: (err: unknown, fallbackTitle = 'Something went wrong') => {
    if (err instanceof ApiError) return toast({ title: err.title, description: err.detail, variant: 'error', duration: 8000 });
    if (err instanceof Error) return toast({ title: fallbackTitle, description: err.message, variant: 'error', duration: 8000 });
    return toast({ title: typeof err === 'string' ? err : fallbackTitle, variant: 'error', duration: 8000 });
  },
};
