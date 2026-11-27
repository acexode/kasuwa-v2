'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, refreshAccessToken, setAccessToken, setOnAuthFailure, setTenant } from './api';
import type { ItemResponse, MeResponse, TenantMembership, TokenResponse } from './contracts';

type AuthState =
  | { status: 'loading'; me: null }
  | { status: 'anonymous'; me: null }
  | { status: 'authenticated'; me: MeResponse };

export type SignUpInput = { name: string; email: string; password: string; workspaceName?: string };

type AuthContextValue = {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<MeResponse>;
  signUp: (input: SignUpInput) => Promise<MeResponse>;
  signOut: () => Promise<void>;
  /** Create an additional workspace for the signed-in user (assumed `POST /tenants`). */
  createWorkspace: (input: { name: string; slug: string }) => Promise<TenantMembership>;
  refreshMe: () => Promise<MeResponse | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function loadMe(): Promise<MeResponse> {
  const r = await api.get<ItemResponse<MeResponse> | MeResponse>('/auth/me');
  return 'data' in r ? r.data : r;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading', me: null });
  const router = useRouter();

  const refreshMe = useCallback(async () => {
    try {
      const me = await loadMe();
      setState({ status: 'authenticated', me });
      return me;
    } catch {
      setState({ status: 'anonymous', me: null });
      return null;
    }
  }, []);

  // Bootstrap: the httpOnly refresh cookie is the only persisted credential.
  useEffect(() => {
    let alive = true;
    (async () => {
      const t = await refreshAccessToken();
      if (!alive) return;
      if (!t) return setState({ status: 'anonymous', me: null });
      await refreshMe();
    })();
    return () => { alive = false; };
  }, [refreshMe]);

  useEffect(() => {
    setOnAuthFailure(() => {
      setAccessToken(null);
      setState({ status: 'anonymous', me: null });
      router.replace(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
    });
    return () => setOnAuthFailure(null);
  }, [router]);

  const afterToken = useCallback(async (t: TokenResponse) => {
    setAccessToken(t.accessToken);
    const me = await loadMe();
    setState({ status: 'authenticated', me });
    return me;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      refreshMe,
      signIn: async (email, password) => afterToken(await api.post<TokenResponse>('/auth/login', { email, password })),
      signUp: async (input) => afterToken(await api.post<TokenResponse>('/auth/signup', input)),
      signOut: async () => {
        try { await api.post('/auth/logout'); } catch { /* cookie may already be gone */ }
        setAccessToken(null);
        setTenant(null);
        setState({ status: 'anonymous', me: null });
        router.replace('/sign-in');
      },
      createWorkspace: async (input) => {
        const r = await api.post<ItemResponse<TenantMembership>>('/tenants', input);
        await refreshMe();
        return r.data;
      },
    }),
    [state, afterToken, refreshMe, router],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth must be used inside <AuthProvider>');
  return c;
}

/** Where to send a user after sign-in. */
export const homeFor = (me: MeResponse, next?: string | null) =>
  next && next.startsWith('/') && !next.startsWith('//') ? next : me.memberships[0] ? `/${me.memberships[0].slug}` : '/create-workspace';
