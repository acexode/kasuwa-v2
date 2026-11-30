'use client';

import * as RAlert from '@radix-ui/react-alert-dialog';
import * as RDialog from '@radix-ui/react-dialog';
import * as RMenu from '@radix-ui/react-dropdown-menu';
import * as RPopover from '@radix-ui/react-popover';
import * as RTooltip from '@radix-ui/react-tooltip';
import { ChevronRightIcon, CloseIcon } from '../icons';
import { type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Button, focusRing, IconButton, type ButtonVariant } from './actions';

// Patterns 13: menus/popovers/command menu fade and rise 4 px in 120 ms (enter), fade out in 96 ms (exit); dialogs scale from 98% in 180 ms.
const exitFade = 'data-[state=closed]:animate-[k-fade-out_var(--k-dur-micro-exit)_var(--k-ease-exit)_forwards]';
const panel = `rounded-card bg-surface shadow-[var(--k-shadow-overlay)] animate-[k-pop-in_var(--k-dur-micro)_var(--k-ease-enter)] ${exitFade} motion-reduce:animate-none`;
const dialogPanel = `rounded-card bg-surface shadow-[var(--k-shadow-overlay)] animate-[k-dialog-in_var(--k-dur-component)_var(--k-ease-enter)] ${exitFade} motion-reduce:animate-none`;

/* ---------- Tooltip ---------- */
export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <RTooltip.Provider delayDuration={400}>{children}</RTooltip.Provider>
);

export type TooltipProps = { content: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' };

/** Wraps a single focusable child. Must be inside TooltipProvider (the app shell provides it). */
export function Tooltip({ content, children, side = 'top' }: TooltipProps) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content side={side} sideOffset={6} className="z-tooltip rounded-menu bg-rail px-2 py-1 text-sm font-medium text-rail-text-strong shadow-[0_0_0_1px_var(--k-rail-active-ring)]">
          {content}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}

/* ---------- Popover ---------- */
export type PopoverProps = {
  /** Which side of the trigger the panel opens on (default below). */
  side?: 'top' | 'right' | 'bottom' | 'left';
  sideOffset?: number;
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  align?: 'start' | 'center' | 'end';
  className?: string;
};

export function Popover({ trigger, children, open, onOpenChange, align = 'start', className, side, sideOffset = 4 }: PopoverProps) {
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content side={side} align={align} sideOffset={sideOffset} className={cn('z-popover p-2', panel, className)}>
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

/* ---------- DropdownMenu (nested) ---------- */
export type MenuItem =
  | { type: 'separator' }
  | { type: 'label'; label: string }
  | {
      type?: 'item';
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect?: () => void;
      /** Presence of children renders a submenu. */
      children?: MenuItem[];
    };

const itemCls =
  'flex h-9 cursor-default items-center gap-2 rounded-chip px-2 text-base outline-none data-[disabled]:text-text-disabled data-[highlighted]:bg-seg-track';

function renderItems(items: MenuItem[]): ReactNode {
  return items.map((it, i) => {
    if (it.type === 'separator') return <RMenu.Separator key={i} className="my-1 h-px bg-divider" />;
    if (it.type === 'label')
      return (
        <RMenu.Label key={i} className="px-2 py-1 text-xs font-medium tracking-wider text-slate uppercase">
          {it.label}
        </RMenu.Label>
      );
    const inner = (
      <>
        {it.icon}
        <span className="flex-1 truncate">{it.label}</span>
        {it.shortcut && <span className="font-mono text-xs text-slate">{it.shortcut}</span>}
      </>
    );
    if (it.children)
      return (
        <RMenu.Sub key={i}>
          <RMenu.SubTrigger className={cn(itemCls, 'data-[state=open]:bg-seg-track')} disabled={it.disabled}>
            {it.icon}
            <span className="flex-1 truncate">{it.label}</span>
            <ChevronRightIcon size={14} className="text-slate" />
          </RMenu.SubTrigger>
          <RMenu.Portal>
            <RMenu.SubContent sideOffset={4} className={cn('z-popover min-w-40 p-1', panel)}>
              {renderItems(it.children)}
            </RMenu.SubContent>
          </RMenu.Portal>
        </RMenu.Sub>
      );
    return (
      <RMenu.Item key={i} className={cn(itemCls, it.danger && 'text-status-critical-text data-[highlighted]:bg-status-critical-tint')} disabled={it.disabled} onSelect={() => it.onSelect?.()}>
        {inner}
      </RMenu.Item>
    );
  });
}

export type DropdownMenuProps = { trigger: ReactNode; items: MenuItem[]; align?: 'start' | 'center' | 'end'; className?: string };

export function DropdownMenu({ trigger, items, align = 'start', className }: DropdownMenuProps) {
  return (
    <RMenu.Root>
      <RMenu.Trigger asChild>{trigger}</RMenu.Trigger>
      <RMenu.Portal>
        <RMenu.Content align={align} sideOffset={4} className={cn('z-popover min-w-44 rounded-menu p-1', panel, className)}>
          {renderItems(items)}
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}

/* ---------- Dialog ---------- */
const overlayCls = `fixed inset-0 z-overlay bg-overlay animate-[k-fade-in_var(--k-dur-micro)_var(--k-ease-enter)] ${exitFade}`;
const sizeCls = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-2xl' };

export type DialogProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof sizeCls;
  /** Close button label (translate it). */
  closeLabel?: string;
};

export function Dialog({ open, onOpenChange, title, description, children, footer, size = 'md', closeLabel = 'Close' }: DialogProps) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={overlayCls} />
        <RDialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn('fixed top-[15vh] left-1/2 z-dialog flex max-h-[75vh] w-[calc(100%-2rem)] -translate-x-1/2 flex-col p-[var(--k-card-pad)]', sizeCls[size], dialogPanel)}
        >
          <div className="mb-3 flex flex-none items-start justify-between gap-2">
            <div>
              <RDialog.Title className="text-lg font-semibold text-ink">{title}</RDialog.Title>
              {description ? (
                <RDialog.Description className="mt-0.5 text-base text-slate">{description}</RDialog.Description>
              ) : null}
            </div>
            <RDialog.Close asChild>
              <IconButton label={closeLabel} size="sm" icon={<CloseIcon size={14} />} />
            </RDialog.Close>
          </div>
          {/* Long content scrolls inside the dialog; the padding keeps focus rings from being clipped. */}
          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 py-0.5">{children}</div>
          {footer ? <div className="mt-4 flex flex-none justify-end gap-2">{footer}</div> : null}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

/* ---------- Modal (bare panel; used by the command menu and help overlay) ---------- */
export type ModalProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Accessible name (visually hidden). */
  label: string;
  children: ReactNode;
  className?: string;
};

export function Modal({ open, onOpenChange, label, children, className }: ModalProps) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={overlayCls} />
        <RDialog.Content
          aria-describedby={undefined}
          className={cn('fixed top-[12vh] left-1/2 z-dialog w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 overflow-hidden', panel, className)}
        >
          <RDialog.Title className="sr-only">{label}</RDialog.Title>
          {children}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

/* ---------- AlertDialog ---------- */
export type AlertDialogProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: ButtonVariant;
  onConfirm: () => void;
};

export function AlertDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  confirmVariant = 'primary',
  onConfirm,
}: AlertDialogProps) {
  return (
    <RAlert.Root open={open} onOpenChange={onOpenChange}>
      <RAlert.Portal>
        <RAlert.Overlay className={overlayCls} />
        <RAlert.Content className={cn('fixed top-[20vh] left-1/2 z-dialog w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 p-[var(--k-card-pad)]', dialogPanel)}>
          <RAlert.Title className="text-lg font-semibold text-ink">{title}</RAlert.Title>
          <RAlert.Description className="mt-1 text-base text-slate">{description ?? ''}</RAlert.Description>
          <div className="mt-4 flex justify-end gap-2">
            <RAlert.Cancel asChild>
              <Button>{cancelLabel}</Button>
            </RAlert.Cancel>
            <RAlert.Action asChild>
              <Button variant={confirmVariant === 'danger' ? 'confirm' : confirmVariant} onClick={onConfirm}>
                {confirmLabel}
              </Button>
            </RAlert.Action>
          </div>
        </RAlert.Content>
      </RAlert.Portal>
    </RAlert.Root>
  );
}

/* ---------- Sheet / SidePanel ---------- */
export type SheetProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  children: ReactNode;
  side?: 'right' | 'left';
  /** Extra header content (e.g. back / expand buttons). */
  headerActions?: ReactNode;
  className?: string;
  modal?: boolean;
  closeLabel?: string;
  /** Second header line. Gives the roomier Relay form-panel header (20/24px padding, 36px close). */
  subtitle?: ReactNode;
  /** Pinned bar under the body (Cancel / Save). */
  footer?: ReactNode;
};

export function Sheet({ open, onOpenChange, title, children, side = 'right', headerActions, className, modal = true, closeLabel = 'Close', subtitle, footer }: SheetProps) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <RDialog.Portal>
        {modal && <RDialog.Overlay className={overlayCls} />}
        <RDialog.Content
          aria-describedby={undefined}
          onInteractOutside={modal ? undefined : (e) => e.preventDefault()}
          className={cn(
            'fixed inset-y-0 z-dialog flex w-full max-w-lg flex-col bg-surface shadow-[var(--k-shadow-overlay)] animate-[k-panel-in_var(--k-dur-component)_var(--k-ease-enter)] data-[state=closed]:animate-[k-fade-out_var(--k-dur-component-exit)_var(--k-ease-exit)_forwards] motion-reduce:animate-none',
            side === 'right' ? 'right-0' : 'left-0',
            className,
          )}
        >
          {subtitle ? (
            <div className="flex shrink-0 items-start gap-3 border-b border-ring px-6 py-5">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <RDialog.Title className="truncate text-lg leading-[normal] font-semibold text-ink">{title}</RDialog.Title>
                <span className="text-[13px] leading-[normal] text-slate">{subtitle}</span>
              </div>
              {headerActions}
              <RDialog.Close asChild>
                <button type="button" aria-label={closeLabel} title={closeLabel} className={cn('flex size-9 flex-none items-center justify-center rounded-[10px] text-slate-strong hover:bg-seg-track', focusRing)}>
                  <CloseIcon size={18} />
                </button>
              </RDialog.Close>
            </div>
          ) : (
            <div className="flex h-12 shrink-0 items-center gap-1 border-b border-divider px-4">
              <RDialog.Title className="flex-1 truncate text-lg font-semibold text-ink">{title}</RDialog.Title>
              {headerActions}
              <RDialog.Close asChild>
                <IconButton label={closeLabel} size="sm" icon={<CloseIcon size={14} />} />
              </RDialog.Close>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto">{children}</div>
          {footer && <div className="flex shrink-0 justify-end gap-2 border-t border-ring px-6 py-4">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
