'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Checkbox, COUNTRIES, Select } from '@kasuwa/ui';
import { ApiError } from '@/lib/api';
import { homeFor, useAuth } from '@/lib/auth';
import { AuthField, AuthHeading, AuthInput, authLink, authPrimary, useAuthAside } from './auth-split';
import { PasskeyButton, SecondFactorStep, SsoDiscovery, useSsoProviders } from '@/features/settings/security/login-steps';

function useSubmit(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setBusy(false);
    }
  };
  const fieldErrors = error instanceof ApiError ? error.fieldErrors : {};
  const general = error && (!(error instanceof ApiError) || Object.keys(fieldErrors).length === 0) ? error.message : null;
  return { busy, submit, fieldErrors, general };
}

function FormShell({ title, sub, children, footer, error }: { title: string; sub?: string; children: ReactNode; footer?: ReactNode; error: string | null }) {
  return (
    <>
      <AuthHeading title={title} sub={sub} />
      {error && <p role="alert" className="m-0 rounded-nav bg-danger-subtle px-3.5 py-3 text-[13px] leading-normal text-status-critical-text">{error}</p>}
      {children}
      {footer && <div className="text-[13.5px] text-slate-strong">{footer}</div>}
    </>
  );
}

const Enter = () => <span aria-hidden className="font-mono text-[11px] font-medium text-fg-on-primary/70">↵</span>;

/** Signed-in users landing on an auth page are sent on to their workspace. */
function useRedirectIfAuthed() {
  const { state } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next');
  useEffect(() => {
    if (state.status === 'authenticated') router.replace(homeFor(state.me, next));
  }, [state, router, next]);
}

export function SignInForm() {
  const t = useTranslations('auth');
  const { signIn, completeSignIn } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [methods, setMethods] = useState<{ code: boolean; sms: boolean } | undefined>();
  const providers = useSsoProviders(email);
  const sso = providers.length > 0;
  useRedirectIfAuthed();
  const finish = async () => {
    const me = await completeSignIn();
    router.replace(homeFor(me, next));
  };
  const { busy, submit, fieldErrors, general } = useSubmit(async () => {
    const r = await signIn(email, password);
    if (r.status === 'challenge') { setMethods(r.methods); return setChallenge(r.token); }
    router.replace(homeFor(r.me, next));
  });
  if (challenge) {
    return (
      <>
        <SecondFactorStep token={challenge} methods={methods} email={email} onDone={finish} passkey={<PasskeyButton email={email || undefined} onDone={finish} label={t('usePasskeyInstead')} />} />
        <p className="m-0 text-[13.5px] text-slate-strong">
          <button type="button" onClick={() => { setChallenge(null); setPassword(''); }} className={authLink}>{t('backToSignIn')}</button>
        </p>
      </>
    );
  }
  return (
    <FormShell
      title={t('signInTitle')}
      sub={t('signInSub')}
      error={null}
      footer={
        <div className="flex flex-col gap-5">
          <p className="m-0">{t('noAccount')} <Link href="/sign-up" className={authLink}>{t('signUp')}</Link></p>
          <span className="text-[12.5px] text-slate">{t('ssoHint')}</span>
        </div>
      }
    >
      {!sso && (
        <>
          <PasskeyButton email={email || undefined} onDone={finish} />
          <div className="flex items-center gap-3 text-[12.5px] text-slate" role="separator">
            <span className="h-px flex-1 bg-divider" />{t('or')}<span className="h-px flex-1 bg-divider" />
          </div>
        </>
      )}
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <AuthField label={t('email')} error={fieldErrors.email}>
          {(id) => <AuthInput id={id} type="email" autoComplete="email webauthn" required value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!fieldErrors.email} />}
        </AuthField>
        <SsoDiscovery providers={providers} />
        {!sso && (
          <>
            <AuthField label={t('password')} error={fieldErrors.password ?? general}>
              {(id) => <AuthInput id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!(fieldErrors.password ?? general)} />}
            </AuthField>
            <Button type="submit" variant="primary" loading={busy} className={authPrimary}>{t('signIn')}<Enter /></Button>
          </>
        )}
      </form>
      {sso && (
        <>
          <PasskeyButton email={email || undefined} onDone={finish} label={t('usePasskey')} />
          <button type="button" onClick={() => setEmail('')} className="self-center text-sm text-slate-strong hover:underline">{t('differentEmail')}</button>
        </>
      )}
    </FormShell>
  );
}

export function SignUpForm() {
  const t = useTranslations('auth');
  const { signUp } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [v, setV] = useState({ name: '', email: '', password: '', phone: '' });
  const [agreed, setAgreed] = useState(false);
  const [termsError, setTermsError] = useState(false);
  useRedirectIfAuthed();
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));
  const { busy, submit, fieldErrors, general } = useSubmit(async () => {
    if (!agreed) { setTermsError(true); return; }
    // No workspace yet: a new account lands on the create-workspace form.
    const me = await signUp({ ...v, phone: v.phone.replace(/[\s-]/g, ''), acceptTerms: true });
    router.replace(homeFor(me, next));
  });
  return (
    <FormShell
      title={t('signUpTitle')}
      sub={t('signUpSub')}
      error={general}
      footer={<>{t('haveAccount')} <Link href="/sign-in" className={authLink}>{t('signIn')}</Link></>}
    >
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <AuthField label={t('name')} error={fieldErrors.name}>
          {(id) => <AuthInput id={id} autoComplete="name" required value={v.name} onChange={set('name')} aria-invalid={!!fieldErrors.name} />}
        </AuthField>
        <AuthField label={t('email')} error={fieldErrors.email}>
          {(id) => <AuthInput id={id} type="email" autoComplete="email" required value={v.email} onChange={set('email')} aria-invalid={!!fieldErrors.email} />}
        </AuthField>
        <AuthField label={t('password')} hint={t('passwordHint')} error={fieldErrors.password}>
          {(id) => <AuthInput id={id} type="password" autoComplete="new-password" required minLength={8} value={v.password} onChange={set('password')} aria-invalid={!!fieldErrors.password} />}
        </AuthField>
        <AuthField label={t('phone')} hint={t('phoneHint')} error={fieldErrors.phone}>
          {(id) => <AuthInput id={id} type="tel" inputMode="tel" autoComplete="tel" required placeholder="+2348012345678" value={v.phone} onChange={set('phone')} aria-invalid={!!fieldErrors.phone} />}
        </AuthField>
        <div className="flex flex-col gap-1.5">
          <Checkbox
            checked={agreed}
            onCheckedChange={(c) => { setAgreed(c === true); if (c === true) setTermsError(false); }}
            aria-invalid={termsError || !!fieldErrors.acceptTerms}
            label={<span className="text-[13px] leading-normal">{t.rich('agreeTerms', {
              terms: (c) => <a href={process.env.NEXT_PUBLIC_TERMS_URL ?? '#'} target="_blank" rel="noreferrer" className={authLink}>{c}</a>,
              privacy: (c) => <a href={process.env.NEXT_PUBLIC_PRIVACY_URL ?? '#'} target="_blank" rel="noreferrer" className={authLink}>{c}</a>,
            })}</span>}
          />
          {(termsError || fieldErrors.acceptTerms) && <span role="alert" className="text-[13px] leading-normal text-status-critical-text">{t('agreeRequired')}</span>}
        </div>
        <Button type="submit" variant="primary" loading={busy} className={authPrimary}>{t('createAccount')}</Button>
      </form>
    </FormShell>
  );
}

const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

const KINDS = ['bpo', 'b2b', 'service', 'small'] as const;
const SIZES = ['solo', 's', 'm', 'l', 'xl'] as const;
const SIDEBAR: Record<(typeof KINDS)[number], string[]> = {
  bpo: ['today', 'conversations', 'service', 'insights', 'automation'],
  b2b: ['today', 'conversations', 'sales', 'insights', 'automation'],
  service: ['today', 'conversations', 'service', 'insights', 'automation'],
  small: ['today', 'conversations', 'sales', 'payments'],
};

/** Right-hand summary of what the workspace starts with; follows the business kind. */
function WorkspaceSummary({ kind, slug }: { kind: (typeof KINDS)[number]; slug: string }) {
  const t = useTranslations('auth.create');
  const rows: { label: string; main: ReactNode; sub: string }[] = [
    { label: t('currency'), main: t('currencyValue'), sub: t('currencySub') },
    { label: t('timeZone'), main: t('timeZoneValue'), sub: t('timeZoneSub') },
    { label: t('compliance'), main: t('complianceValue'), sub: t('complianceSub') },
    {
      label: t('sidebar'),
      main: SIDEBAR[kind].map((k) => (
        <span key={k} className="mb-1 mr-1 inline-flex h-[26px] items-center rounded-tag px-[9px] text-[13px] text-rail-text-strong shadow-[inset_0_0_0_1px_var(--k-rail-kbd-ring)]">{t(`nav.${k}`)}</span>
      )),
      sub: t('sidebarSub', { kind: t(`kinds.${kind}.name`) }),
    },
  ];
  return (
    <div className="flex max-w-[560px] flex-col">
      <span className="text-xs font-semibold tracking-[0.08em] text-jade-glow">{t('startsWith')}</span>
      <div className="h-2" />
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[140px_minmax(0,1fr)] gap-4 border-b border-rail-border py-3.5">
          <span className="text-[13px] text-rail-kbd-fg">{r.label}</span>
          <span className="flex flex-col gap-[3px]">
            <span className="text-[17px] font-medium text-fg-on-primary">{r.main}</span>
            <span className="text-[13px] text-rail-kbd-fg">{r.sub}</span>
          </span>
        </div>
      ))}
      <div className="grid grid-cols-[140px_minmax(0,1fr)] gap-4 border-b border-rail-border py-3.5">
        <span className="text-[13px] text-rail-kbd-fg">{t('address')}</span>
        <span className="font-mono text-[15px] text-fg-on-primary">{slug || '…'}.kasuwa.ng</span>
      </div>
    </div>
  );
}

export function CreateWorkspaceForm() {
  const t = useTranslations('auth');
  const { createWorkspace, state, signOut } = useAuth();
  const router = useRouter();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  // The kind sets the starting sidebar order; the size only shapes the preview today.
  const [kind, setKind] = useState<(typeof KINDS)[number]>('b2b');
  const [country, setCountry] = useState('NG');
  const [size, setSize] = useState<(typeof SIZES)[number]>('m');
  const aside = useMemo(() => <WorkspaceSummary kind={kind} slug={slug} />, [kind, slug]);
  useAuthAside(aside);
  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/sign-in?next=/create-workspace');
  }, [state, router]);
  const { busy, submit, fieldErrors, general } = useSubmit(async () => {
    const m = await createWorkspace({ name, slug, businessKind: kind });
    router.replace(`/${m.slug}`);
  });
  const tc = useTranslations('auth.create');
  return (
    <FormShell title={t('createWorkspaceTitle')} sub={tc('sub')} error={general} footer={<button type="button" onClick={() => void signOut()} className="text-slate-strong hover:underline">{t('signOut')}</button>}>
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <AuthField label={t('workspaceName')} error={fieldErrors.name}>
          {(id) => (
            <AuthInput id={id} required value={name} onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)); }} aria-invalid={!!fieldErrors.name} />
          )}
        </AuthField>
        <AuthField label={tc('webAddress')} error={fieldErrors.slug}>
          {(id) => (
            <span className="flex h-11 items-center rounded-nav bg-surface px-3 font-mono text-[15px] shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
              <input id={id} required value={slug} onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }} aria-invalid={!!fieldErrors.slug} className="min-w-0 flex-1 bg-transparent font-mono outline-none focus-visible:ring-2 focus-visible:ring-focus" style={{ maxWidth: `${Math.max(slug.length, 1)}ch` }} />
              <span className="text-slate">.kasuwa.ng</span>
            </span>
          )}
        </AuthField>
        <AuthField label={tc('country')} hint={tc('webAddressHint')}>
          {(id) => <Select id={id} value={country} onValueChange={setCountry} options={COUNTRIES.map((c) => ({ value: c.iso, label: c.name }))} className="!h-11 !rounded-nav !bg-surface" />}
        </AuthField>
        <div className="flex flex-col gap-2" role="radiogroup" aria-label={tc('kind')}>
          <span className="text-[13px] font-semibold">{tc('kind')}</span>
          <div className="grid grid-cols-2 gap-2">
            {KINDS.map((k) => {
              const on = k === kind;
              return (
                <label key={k} className={`flex cursor-pointer flex-col gap-1 rounded-nav px-3.5 py-3 ${on ? 'bg-jade-tint shadow-[inset_0_0_0_1.5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]'}`}>
                  <input type="radio" name="kind" className="sr-only" checked={on} onChange={() => setKind(k)} />
                  <span className="flex items-center gap-2 text-[14.5px] font-semibold">
                    <span className={`size-3.5 shrink-0 rounded-full bg-surface ${on ? 'shadow-[inset_0_0_0_4px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1.5px_var(--k-text-disabled)]'}`} />
                    {tc(`kinds.${k}.name`)}
                  </span>
                  <span className="pl-[22px] text-[12.5px] leading-[1.45] text-slate-strong">{tc(`kinds.${k}.sub`)}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold">{tc('size')}</span>
          <div className="flex gap-0.5 rounded-nav bg-seg-track p-0.5" role="radiogroup" aria-label={tc('size')}>
            {SIZES.map((z) => (
              <button key={z} type="button" role="radio" aria-checked={z === size} onClick={() => setSize(z)}
                className={`flex-1 rounded-lg py-2 text-center text-sm ${z === size ? 'bg-surface font-semibold shadow-sm' : 'text-slate-strong'}`}>{tc(`sizes.${z}`)}</button>
            ))}
          </div>
        </div>
        <Button type="submit" variant="primary" loading={busy} disabled={!name || !slug} className={authPrimary}>{t('createWorkspace')}<Enter /></Button>
      </form>
    </FormShell>
  );
}
