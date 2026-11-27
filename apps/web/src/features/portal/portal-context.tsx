'use client';

import { createContext, useContext } from 'react';
import type { PortalInfo, PortalMe } from './portal-client';

export type PortalCtx = {
  tenant: string; portal: string; info: PortalInfo; me: PortalMe; token: string;
  get: <T>(path: string) => Promise<T>;
  send: <T>(method: string, path: string, body?: unknown) => Promise<T>;
  href: (path?: string) => string;
  can: (perm: string) => boolean;
  signOut: () => Promise<void>;
};

export const PortalContext = createContext<PortalCtx | null>(null);

export function usePortal(): PortalCtx {
  const c = useContext(PortalContext);
  if (!c) throw new Error('usePortal outside PortalApp');
  return c;
}

export const errMessage = (e: unknown, fallback: string): string => (e instanceof Error && e.message ? e.message : fallback);
