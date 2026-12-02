'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Banner, CardIcon, FileTextIcon, GroupIcon, KnowledgeBaseIcon, PlusIcon, Skeleton, WebchatIcon } from '@kasuwa/ui';
import { BrandTile, initials, PoweredBy, PublicFrame, PublicHeader, publicInput, publicPrimary, publicSecondary } from '@/features/public/public-frame';
import { brandStyle, getPortalToken, portalFetch, portalHref, setPortalToken, type PortalInfo, type PortalMe } from './portal-client';
import { BpoPortal } from './bpo-portal';
import { errMessage, PortalContext, usePortal, type PortalCtx } from './portal-context';
import { CustomerPortal } from './customer-portal';
import { SsoCallback } from './sso-callback';
import { tabClass } from './portal-ui';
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
  const sso = () => run(async () => {
    const r = (await portalFetch<{ data: { url: string; state: string } }>(`${base}/sso/start`, { method: 'POST', body: {} })).data;
    try { sessionStorage.setItem(`kasuwa.portal.sso.${tenant}.${portal}`, r.state); } catch { /* the callback then refuses, which is the safe outcome */ }
    window.location.assign(r.url);
  });
  const forgot = () => run(async () => {
    await portalFetch(`${base}/password/forgot`, { method: 'POST', body: { email } });
    setNotice(t('resetSent'));
    setStep('credentials');
  });

  const label = 'flex flex-col gap-1.5 text-[13px] font-semibold';
  const name = info.branding.title ?? info.name;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold leading-[1.2] tracking-[-0.02em]">{t('titleFor', { name })}</h1>
        {info.branding.welcome && <p className="text-[15px] leading-normal text-slate-strong">{info.branding.welcome}</p>}
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      {notice && <Banner tone="success">{notice}</Banner>}
      <label className={label}>{t('email')}<input className={publicInput} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      {step === 'credentials' && info.signIn.password && (
        <>
          <label className={label}>{t('password')}<input className={publicInput} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <button type="button" className={publicPrimary} disabled={busy || !email || !password} onClick={() => void login()}>{t('signIn')}</button>
        </>
      )}
      {step === 'credentials' && info.signIn.sso && (
        <button type="button" className={publicSecondary} disabled={busy} onClick={() => void sso()}>{t('sso', { name: info.signIn.ssoLabel || t('ssoDefault') })}</button>
      )}
      {step === 'credentials' && info.signIn.emailOtp && (
        <button type="button" className={publicSecondary} disabled={!email || busy} onClick={() => void requestCode()}>{t('emailMeCode')}</button>
      )}
      {step === 'code' && (
        <>
          <label className={label}>{t('code')}<input className={publicInput} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <button type="button" className={publicPrimary} disabled={busy || code.length !== 6} onClick={() => void verify()}>{t('verify')}</button>
        </>
      )}
      {step === 'credentials' && info.signIn.password && (
        <button type="button" className="self-start text-sm font-semibold text-[var(--t-brand)] disabled:opacity-50" disabled={!email || busy} onClick={() => void forgot()}>{t('forgot')}</button>
      )}
    </div>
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
  const label = 'flex flex-col gap-1.5 text-[13px] font-semibold';
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold leading-[1.2] tracking-[-0.02em]">{t('title')}</h1>
      {error && <Banner tone="danger">{error}</Banner>}
      <label className={label}>{t('name')}<input className={publicInput} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className={label}>{t('password')}<input className={publicInput} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /><span className="text-xs font-normal text-slate">{t('passwordHint')}</span></label>
      <button type="button" className={publicPrimary} disabled={busy || password.length < 10 || !token} onClick={() => void submit()}>{t('save')}</button>
    </div>
  );
}

type NavLink = { path: string; label: string; show: boolean };

const NAV_ICONS: Record<string, typeof CardIcon> = { '/tickets': WebchatIcon, '/help': KnowledgeBaseIcon, '/community': GroupIcon, '/deals': CardIcon, '/leads': GroupIcon, '/mdf': CardIcon, '/assets': FileTextIcon, '/client': FileTextIcon };

/** Header and navigation per the customer-facing designs: tenant tile and name, underlined tabs, tabs along the bottom on a phone. */
export function Shell({ children, links, bleed = false }: { children: ReactNode; links: NavLink[]; bleed?: boolean }) {
  const { info, me, href, signOut, can } = usePortal();
  const t = useTranslations('portal.shell');
  const pathname = usePathname();
  const shown = links.filter((l) => l.show);
  const title = info.branding.title ?? info.name;
  const active = (path: string) => pathname.startsWith(href(path));
  const who = me.name || me.email;
  const newRequest = info.kind === 'customer' && can('tickets.create') && pathname === href('/tickets');
  return (
    <div className="tenant-theme flex min-h-dvh flex-col bg-surface font-sans text-ink" style={brandStyle(info.branding) as CSSProperties}>
      <header className="flex h-14 flex-none items-center gap-2.5 border-b border-ring bg-surface px-4 md:h-16 md:gap-3 md:px-10">
        <Link href={href()} className="flex items-center gap-2.5"><BrandTile name={title} logoUrl={info.branding.logoUrl} size={32} /><span className="flex flex-col"><span className="text-[15px] font-semibold md:text-base">{title}</span>{info.kind !== 'customer' && <span className="-mt-0.5 hidden text-xs font-normal text-slate md:block">{t(info.kind === 'bpo' ? 'clientView' : 'partnerPortal')}</span>}</span></Link>
        <nav aria-label={t('navigation')} className="ms-6 hidden gap-[22px] md:flex">
          {shown.map((l) => <Link key={l.path} href={href(l.path)} aria-current={active(l.path) ? 'page' : undefined} className={tabClass(active(l.path), 'h-16')}>{l.label}</Link>)}
        </nav>
        {info.kind === 'bpo' && <span className="ms-auto hidden items-center gap-2 text-[13px] text-slate md:flex">{t('deliveredBy')}<span className="inline-flex h-5 items-center rounded px-1.5 text-[11px] font-bold text-slate-strong ring-1 ring-ring-control">{info.tenant.toUpperCase()}</span><span aria-hidden className="ms-2 h-6 w-px bg-ring" /></span>}
        <span className={`${info.kind === 'bpo' ? 'ms-3' : 'ms-auto'} hidden items-center gap-2.5 text-sm text-slate-strong md:flex`}>{who}<span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-[var(--t-brand-tint)] text-xs font-bold text-[var(--t-brand-deep)]">{initials(who)}</span></span>
        <button type="button" onClick={() => void signOut()} className="ms-auto text-[13px] font-semibold text-[var(--t-brand)] md:ms-2">{t('signOut')}</button>
        {newRequest && <Link href={href('/tickets/new')} aria-label={t('newRequest')} className="flex size-10 items-center justify-center rounded-xl bg-[var(--t-brand)] text-[var(--t-brand-ink)] md:hidden"><PlusIcon size={18} aria-hidden /></Link>}
      </header>
      <main className={bleed ? 'flex min-h-0 w-full flex-1 flex-col pb-16 md:pb-0' : `mx-auto w-full ${info.kind === 'customer' ? 'max-w-5xl' : 'max-w-[1440px]'} flex-1 px-4 py-5 pb-24 md:px-10 md:py-8 md:pb-8`}>{children}</main>
      <div className="hidden md:block"><PoweredBy label={t('poweredBy')} /></div>
      <nav aria-label={t('navigation')} className="fixed inset-x-0 bottom-0 z-10 grid border-t border-ring bg-surface md:hidden" style={{ gridTemplateColumns: `repeat(${Math.max(shown.length, 1)}, 1fr)` }}>
        {shown.map((l) => {
          const Icon = NAV_ICONS[l.path] ?? FileTextIcon;
          const on = active(l.path);
          return (
            <Link key={l.path} href={href(l.path)} aria-current={on ? 'page' : undefined} className={`flex flex-col items-center gap-[3px] pb-3.5 pt-2 text-[11.5px] font-medium ${on ? 'text-[var(--t-brand-deep)]' : 'text-slate-strong'}`}>
              <Icon size={20} aria-hidden />{l.label}
            </Link>
          );
        })}
      </nav>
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
      <PublicFrame poweredBy={t('shell.poweredBy')} style={style} legal={{ ...info.data.legal, privacyLabel: t('shell.privacyPolicy'), termsLabel: t('shell.terms') }}>
        <PublicHeader name={info.data.branding.title ?? info.data.name} logoUrl={info.data.branding.logoUrl} />
        <div className="flex flex-1 flex-col px-4 py-5">
          {first === 'accept' ? <Accept tenant={tenant} portal={portal} onToken={onToken} /> : first === 'sso' && path[1] === 'callback' ? <SsoCallback tenant={tenant} portal={portal} onToken={onToken} /> : token ? <Skeleton className="h-48" /> : <SignIn tenant={tenant} portal={portal} info={info.data} onToken={onToken} />}
        </div>
      </PublicFrame>
    );
  }
  if (!ctx) return <main className="mx-auto max-w-sm p-6"><Skeleton className="h-48" /></main>;

  const kind = ctx.info.kind;
  const links: NavLink[] = [
    { path: '/tickets', label: t('nav.tickets'), show: kind === 'customer' && ctx.can('tickets.read') && ctx.info.features?.tickets !== false },
    { path: '/help', label: t('nav.help'), show: ctx.can('kb.read') && ctx.info.features?.help !== false },
    { path: '/community', label: t('nav.community'), show: ctx.can('community.read') && ctx.info.features?.community !== false },
    { path: '/invoices', label: t('nav.invoices'), show: kind === 'customer' && !!ctx.me.capabilities.invoices && ctx.can('account.users') },
    { path: '/callback', label: t('nav.callback'), show: kind === 'customer' && !!ctx.me.capabilities.callback },
    { path: '/chat', label: t('nav.chat'), show: kind === 'customer' && !!ctx.me.capabilities.chat },
    { path: '/contact', label: t('nav.contact'), show: kind === 'customer' && !!ctx.me.capabilities.contact },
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
  else page = <BpoPortal />;

  return (
    <PortalContext.Provider value={ctx}>
      <Shell links={links} bleed={kind === 'customer' && first === 'tickets'}>{page}</Shell>
    </PortalContext.Provider>
  );
}
