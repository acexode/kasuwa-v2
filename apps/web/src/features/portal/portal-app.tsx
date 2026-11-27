'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Banner, Button, Card, Field, Input, Skeleton } from '@kasuwa/ui';
import { brandStyle, getPortalToken, portalFetch, portalHref, setPortalToken, type PortalInfo, type PortalMe } from './portal-client';
import { BpoPortal } from './bpo-portal';
import { errMessage, PortalContext, usePortal, type PortalCtx } from './portal-context';
import { CustomerPortal } from './customer-portal';
import { CommunityPortal } from '../community/community-portal';
import { PartnerPortal } from '../partners/partner-portal';

const errMsg = errMessage;

function SignIn({ tenant, portal, info, onToken }: { tenant: string; portal: string; info: PortalInfo; onToken: (t: string) => void }) {
  const t = useTranslations('portal.signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'credentials' | 'code' | 'forgot'>('credentials');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/portal/public/${encodeURIComponent(tenant)}/${encodeURIComponent(portal)}`;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };
  const done = (d: { accessToken?: string; status?: string }) => {
    if (d.accessToken) onToken(d.accessToken);
    else setStep('code');
  };
  const login = () => run(async () => done((await portalFetch<{ data: { accessToken?: string; status?: string } }>(`${base}/login`, { method: 'POST', body: { email, password } })).data));
  const requestCode = () => run(async () => {
    await portalFetch(`${base}/otp/request`, { method: 'POST', body: { email } });
    setStep('code');
    setNotice(t('codeSent'));
  });
  const verify = () => run(async () => done((await portalFetch<{ data: { accessToken: string } }>(`${base}/otp/verify`, { method: 'POST', body: { email, code } })).data));
  const forgot = () => run(async () => {
    await portalFetch(`${base}/password/forgot`, { method: 'POST', body: { email } });
    setNotice(t('resetSent'));
    setStep('credentials');
  });

  return (
    <Card className="mx-auto flex w-full max-w-sm flex-col gap-3">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      {info.branding.welcome && <p className="text-base text-fg-muted">{info.branding.welcome}</p>}
      {error && <Banner tone="danger">{error}</Banner>}
      {notice && <Banner tone="success">{notice}</Banner>}
      <Field label={t('email')}>{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
      {step === 'credentials' && info.signIn.password && (
        <>
          <Field label={t('password')}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
          <Button variant="primary" loading={busy} disabled={!email || !password} onClick={() => void login()}>{t('signIn')}</Button>
          <Button variant="ghost" disabled={!email || busy} onClick={() => void forgot()}>{t('forgot')}</Button>
        </>
      )}
      {step === 'credentials' && info.signIn.emailOtp && (
        <Button variant="secondary" disabled={!email || busy} onClick={() => void requestCode()}>{t('emailMeCode')}</Button>
      )}
      {step === 'code' && (
        <>
          <Field label={t('code')}>{(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
          <Button variant="primary" loading={busy} disabled={code.length !== 6} onClick={() => void verify()}>{t('verify')}</Button>
        </>
      )}
    </Card>
  );
}

function Accept({ tenant, portal, onToken }: { tenant: string; portal: string; onToken: (t: string) => void }) {
  const t = useTranslations('portal.accept');
  const [token] = useState(() => (typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('token') ?? '')));
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await portalFetch<{ data: { accessToken: string } }>(`/portal/public/${encodeURIComponent(tenant)}/${encodeURIComponent(portal)}/accept`, { method: 'POST', body: { token, password, name: name || undefined } });
      onToken(r.data.accessToken);
    } catch (e) {
      setError(errMsg(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="mx-auto flex w-full max-w-sm flex-col gap-3">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      {error && <Banner tone="danger">{error}</Banner>}
      <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={t('password')} hint={t('passwordHint')}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
      <Button variant="primary" loading={busy} disabled={password.length < 10 || !token} onClick={() => void submit()}>{t('save')}</Button>
    </Card>
  );
}

type NavLink = { path: string; label: string; show: boolean };

function Shell({ children, links }: { children: ReactNode; links: NavLink[] }) {
  const { info, me, href, signOut } = usePortal();
  const t = useTranslations('portal.shell');
  return (
    <div className="min-h-dvh bg-bg-subtle text-fg">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
          {info.branding.logoUrl && <img src={info.branding.logoUrl} alt="" className="h-8 w-auto" />}
          <Link href={href()} className="text-lg font-semibold">{info.branding.title ?? info.name}</Link>
          <nav aria-label={t('navigation')} className="ml-4 flex flex-wrap gap-3">
            {links.filter((l) => l.show).map((l) => <Link key={l.path} href={href(l.path)} className="text-base text-fg-muted hover:text-fg">{l.label}</Link>)}
          </nav>
          <span className="ml-auto text-sm text-fg-muted">{me.name || me.email}</span>
          <Button size="sm" variant="ghost" onClick={() => void signOut()}>{t('signOut')}</Button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}

export function PortalApp({ tenant, portal, path }: { tenant: string; portal: string; path: string[] }) {
  const t = useTranslations('portal');
  const router = useRouter();
  const qc = useQueryClient();
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setToken(getPortalToken(tenant, portal));
    setReady(true);
  }, [tenant, portal]);

  const info = useQuery({ queryKey: ['portal', tenant, portal, 'info'], queryFn: async () => (await portalFetch<{ data: PortalInfo }>(`/portal/public/${encodeURIComponent(tenant)}/${encodeURIComponent(portal)}`)).data, retry: false });
  const me = useQuery({
    queryKey: ['portal', tenant, portal, 'me', token], enabled: !!token, retry: false,
    queryFn: async () => (await portalFetch<{ data: PortalMe }>('/portal/me', { token })).data,
  });

  const onToken = useCallback((tok: string | null) => {
    setPortalToken(tenant, portal, tok);
    setToken(tok);
    void qc.invalidateQueries({ queryKey: ['portal', tenant, portal] });
    router.replace(portalHref(tenant, portal));
  }, [tenant, portal, qc, router]);

  useEffect(() => {
    // an expired or revoked session sends the visitor back to sign in
    if (token && me.error) {
      setPortalToken(tenant, portal, null);
      setToken(null);
    }
  }, [token, me.error, tenant, portal]);

  const ctx = useMemo<PortalCtx | null>(() => {
    if (!token || !info.data || !me.data) return null;
    const perms = new Set(me.data.permissions);
    return {
      tenant, portal, info: info.data, me: me.data, token,
      get: (p) => portalFetch(p, { token }),
      send: (method, p, body) => portalFetch(p, { method, body, token }),
      href: (p = '') => portalHref(tenant, portal, p),
      can: (perm) => perms.has(perm),
      signOut: async () => {
        await portalFetch('/portal/logout', { method: 'POST', token }).catch(() => undefined);
        onToken(null);
      },
    };
  }, [token, info.data, me.data, tenant, portal, onToken]);

  if (info.error) return <main className="p-10 text-center">{t('notFound')}</main>;
  if (!ready || !info.data) return <main className="mx-auto max-w-sm p-6"><Skeleton className="h-48" /></main>;
  const style = brandStyle(info.data.branding) as CSSProperties;
  const first = path[0] ?? '';

  if (!token || (token && me.isLoading)) {
    return (
      <div className="min-h-dvh bg-bg-subtle p-6 text-fg" style={style}>
        <h1 className="mb-6 text-center text-2xl font-semibold">{info.data.branding.title ?? info.data.name}</h1>
        {first === 'accept' ? <Accept tenant={tenant} portal={portal} onToken={onToken} /> : token ? <Skeleton className="mx-auto h-48 max-w-sm" /> : <SignIn tenant={tenant} portal={portal} info={info.data} onToken={onToken} />}
      </div>
    );
  }
  if (!ctx) return <main className="mx-auto max-w-sm p-6"><Skeleton className="h-48" /></main>;

  const kind = ctx.info.kind;
  const links: NavLink[] = [
    { path: '/tickets', label: t('nav.tickets'), show: kind === 'customer' && ctx.can('tickets.read') },
    { path: '/help', label: t('nav.help'), show: ctx.can('kb.read') },
    { path: '/community', label: t('nav.community'), show: ctx.can('community.read') },
    { path: '/deals', label: t('nav.deals'), show: kind === 'partner' && ctx.can('partner.deals') },
    { path: '/leads', label: t('nav.leads'), show: kind === 'partner' && ctx.can('partner.leads') },
    { path: '/mdf', label: t('nav.mdf'), show: kind === 'partner' && ctx.can('partner.mdf') },
    { path: '/assets', label: t('nav.assets'), show: kind === 'partner' && ctx.can('partner.assets') },
    { path: '/client', label: t('nav.client'), show: kind === 'bpo' },
  ];

  let page: ReactNode;
  if (first === 'community') page = <CommunityPortal path={path.slice(1)} />;
  else if (kind === 'customer') page = <CustomerPortal path={path} />;
  else if (kind === 'partner') page = <PartnerPortal path={path} />;
  else page = <BpoPortal path={path} />;

  return (
    <PortalContext.Provider value={ctx}>
      <div style={style}>
        <Shell links={links}>{page}</Shell>
      </div>
    </PortalContext.Provider>
  );
}
