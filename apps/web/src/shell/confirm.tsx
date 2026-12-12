'use client';

import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from 'react';
import { AlertDialog, Button, Dialog, Input } from '@kasuwa/ui';

/**
 * CONFIRM HELPER:
 *   const confirm = useConfirm();
 *   if (await confirm({ title: 'Delete 3 people?', description: '...', confirmLabel: 'Delete', danger: true })) { ... }
 */
export type ConfirmOptions = { title: string; description?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean };
type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

/**
 * PROMPT HELPER (the in-app replacement for window.prompt): resolves with the trimmed text, or null when cancelled (or left empty, unless `optional`).
 *   const text = await usePrompt()({ title: 'Name the model', label: 'Name', confirmLabel: 'Create' });
 */
export type PromptOptions = { title: string; description?: string; label?: string; placeholder?: string; initial?: string; /** Allow confirming with nothing typed (resolves ''). */ optional?: boolean; confirmLabel?: string; cancelLabel?: string };
type PendingPrompt = PromptOptions & { resolve: (v: string | null) => void };

const Ctx = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null);
const PromptCtx = createContext<((o: PromptOptions) => Promise<string | null>) | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useTranslations('common');
  const [pending, setPending] = useState<Pending | null>(null);
  const ref = useRef<Pending | null>(null);
  const [prompt, setPromptState] = useState<PendingPrompt | null>(null);
  const [text, setText] = useState('');
  const promptRef = useRef<PendingPrompt | null>(null);
  const inputId = useId();
  const ask = useCallback(
    (o: PromptOptions) =>
      new Promise<string | null>((resolve) => {
        promptRef.current = { ...o, resolve };
        setText(o.initial ?? '');
        setPromptState(promptRef.current);
      }),
    [],
  );
  const settlePrompt = (v: string | null) => {
    const cur = promptRef.current;
    cur?.resolve(v === null ? null : v.trim() || (cur.optional ? '' : null));
    promptRef.current = null;
    setPromptState(null);
  };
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
      <PromptCtx.Provider value={ask}>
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
      <Dialog
        open={!!prompt}
        onOpenChange={(o) => !o && settlePrompt(null)}
        title={prompt?.title ?? ''}
        description={prompt?.description}
        size="sm"
        closeLabel={t('close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => settlePrompt(null)}>{prompt?.cancelLabel ?? t('cancel')}</Button>
            <Button variant="primary" disabled={!prompt?.optional && !text.trim()} onClick={() => settlePrompt(text)}>{prompt?.confirmLabel ?? t('confirm')}</Button>
          </>
        }
      >
        <form onSubmit={(e) => { e.preventDefault(); if (prompt?.optional || text.trim()) settlePrompt(text); }} className="flex flex-col gap-1.5">
          {prompt?.label && <label htmlFor={inputId} className="text-[13px] font-medium text-ink">{prompt.label}</label>}
          <Input id={inputId} autoFocus value={text} placeholder={prompt?.placeholder} onChange={(e) => setText(e.target.value)} />
        </form>
      </Dialog>
      </PromptCtx.Provider>
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return c;
}

export function usePrompt() {
  const c = useContext(PromptCtx);
  if (!c) throw new Error('usePrompt must be used inside <ConfirmProvider>');
  return c;
}
