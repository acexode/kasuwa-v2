'use client';

import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { AlertDialog } from '@kasuwa/ui';

/**
 * CONFIRM HELPER:
 *   const confirm = useConfirm();
 *   if (await confirm({ title: 'Delete 3 people?', description: '...', confirmLabel: 'Delete', danger: true })) { ... }
 */
export type ConfirmOptions = { title: string; description?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean };
type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

const Ctx = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useTranslations('common');
  const [pending, setPending] = useState<Pending | null>(null);
  const ref = useRef<Pending | null>(null);
  const confirm = useCallback(
    (o: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        ref.current = { ...o, resolve };
        setPending(ref.current);
      }),
    [],
  );
  const settle = (ok: boolean) => {
    ref.current?.resolve(ok);
    ref.current = null;
    setPending(null);
  };
  return (
    <Ctx.Provider value={confirm}>
      {children}
      <AlertDialog
        open={!!pending}
        onOpenChange={(o) => !o && settle(false)}
        title={pending?.title ?? ''}
        description={pending?.description}
        confirmLabel={pending?.confirmLabel ?? t('confirm')}
        cancelLabel={pending?.cancelLabel ?? t('cancel')}
        confirmVariant={pending?.danger ? 'danger' : 'primary'}
        onConfirm={() => settle(true)}
      />
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return c;
}
