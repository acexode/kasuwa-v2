'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * PAGE CHROME SLOTS: the top bar has two slots a page can fill from anywhere in its tree.
 *
 *   <BreadcrumbSlot><Breadcrumb items={[...]} /></BreadcrumbSlot>
 *   <PageActions><Button>New</Button></PageActions>
 *
 * Content unmounts with the page, so there is nothing to clean up.
 */
type Slots = { crumbs: HTMLElement | null; actions: HTMLElement | null; setCrumbs: (e: HTMLElement | null) => void; setActions: (e: HTMLElement | null) => void };
const Ctx = createContext<Slots | null>(null);

export function PageChromeProvider({ children }: { children: ReactNode }) {
  const [crumbs, setCrumbs] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  return <Ctx.Provider value={{ crumbs, actions, setCrumbs, setActions }}>{children}</Ctx.Provider>;
}

export function BreadcrumbTarget({ className }: { className?: string }) {
  const c = useContext(Ctx);
  return <div ref={c?.setCrumbs} className={className} />;
}
export function ActionsTarget({ className }: { className?: string }) {
  const c = useContext(Ctx);
  return <div ref={c?.setActions} className={className} />;
}

export function BreadcrumbSlot({ children }: { children: ReactNode }) {
  const el = useContext(Ctx)?.crumbs;
  return el ? createPortal(children, el) : null;
}
export function PageActions({ children }: { children: ReactNode }) {
  const el = useContext(Ctx)?.actions;
  return el ? createPortal(children, el) : null;
}

/** Visually hidden page heading for screens whose visible title lives in the breadcrumb. */
export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="sr-only">{children}</h1>;
}
