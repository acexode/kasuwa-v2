'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { takeEarlyMe } from './early-refresh';
import { api, refreshAccessToken, setAccessToken, setOnAuthFailure, setTenant } from './api';
import { flattenMe, isLiveMembership, type ApiMeResponse, type ItemResponse, type LoginChallenge, type MeResponse, type TenantMembership, type TokenResponse } from './contracts';

type AuthState =
  | { status: 'loading'; me: null }
  | { status: 'anonymous'; me: null }
  | { status: 'authenticated'; me: MeResponse };

export type SignInResult = { status: 'ok'; me: MeResponse } | { status: 'challenge'; token: string; methods?: { code: boolean; sms: boolean } };

export type SignUpInput = { name: string; email: string; password: string; phone: string; acceptTerms: true };

type AuthContextValue = {
  state: AuthState;
  /** Resolves `challenge` when the account needs a second factor (render `SecondFactorStep`, then call `completeSignIn`). */
  signIn: (email: string, password: string) => Promise<SignInResult>;
  /** Call once an access token is stored by a second factor or passkey: loads the profile and marks the session signed in. */
  completeSignIn: () => Promise<MeResponse>;
  signUp: (input: SignUpInput) => Promise<MeResponse>;
  signOut: () => Promise<void>;
  /** Create an additional workspace for the signed-in user (assumed `POST /tenants`). */
  createWorkspace: (input: { name: string; slug: string; businessKind?: string }) => Promise<TenantMembership>;
  refreshMe: () => Promise<MeResponse | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type MeBody = ApiMeResponse | MeResponse;

/** Accepts the API's nested memberships (`{ memberId, tenant }`) and the already-flat shape. */
const normaliseMe = (m: MeBody): MeResponse =>
  m.memberships.some((x) => 'tenant' in x) ? flattenMe(m as ApiMeResponse) : (m as MeResponse);

async function loadMe(): Promise<MeResponse> {
  // First load: the <head> script already asked for /me right after the refresh. Fall back to a normal request if it failed.
  const early = takeEarlyMe();
  if (early) {
    const e = (await early) as ItemResponse<MeBody> | MeBody | null;
    if (e) return normaliseMe('data' in e ? e.data : e);
  }
  const r = await api.get<ItemResponse<MeBody> | MeBody>('/auth/me');
  return normaliseMe('data' in r ? r.data : r);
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
      signIn: async (email, password) => {
        const r = await api.post<TokenResponse | LoginChallenge>('/auth/login', { email, password });
        if ('challenge' in r) return { status: 'challenge', token: r.challenge.token, methods: r.challenge.methods };
        return { status: 'ok', me: await afterToken(r) };
      },
      completeSignIn: async () => {
        const me = await loadMe();
        setState({ status: 'authenticated', me });
        return me;
      },
      signUp: async ({ name, email, password, phone, acceptTerms }) =>
        afterToken(await api.post<TokenResponse>('/auth/signup', { name, email, password, phone, acceptTerms })),
      signOut: async () => {
        try { await api.post('/auth/logout'); } catch { /* cookie may already be gone */ }
        setAccessToken(null);
        setTenant(null);
        setState({ status: 'anonymous', me: null });
        router.replace('/sign-in');
      },
      createWorkspace: async (input) => {
        const r = await api.post<ItemResponse<{ id: string; slug: string }>>('/tenants', input);
        await refreshMe();
        return { tenantId: r.data.id, memberId: '', slug: r.data.slug, name: input.name };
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
export const homeFor = (me: MeResponse, next?: string | null) => {
  if (next && next.startsWith('/') && !next.startsWith('//')) return next;
  // A deleted or suspended workspace cannot be opened, so it is never the landing place.
  const first = me.memberships.find(isLiveMembership);
  return first ? `/${first.slug}` : '/create-workspace';
};
