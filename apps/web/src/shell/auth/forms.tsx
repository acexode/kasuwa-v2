'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Banner, Button, Field, Input } from '@kasuwa/ui';
import { ApiError } from '@/lib/api';
import { homeFor, useAuth } from '@/lib/auth';
import { PasskeyButton, SecondFactorStep, SsoDiscovery } from '@/features/settings/security/login-steps';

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

function FormShell({ title, children, footer, error }: { title: string; children: ReactNode; footer: ReactNode; error: string | null }) {
  return (
    <>
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {error && <Banner tone="danger" className="mb-3">{error}</Banner>}
      {children}
      <p className="mt-4 text-center text-base text-fg-muted">{footer}</p>
    </>
  );
}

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
  useRedirectIfAuthed();
  const finish = async () => {
    const me = await completeSignIn();
    router.replace(homeFor(me, next));
  };
  const { busy, submit, fieldErrors, general } = useSubmit(async () => {
    const r = await signIn(email, password);
    if (r.status === 'challenge') return setChallenge(r.token);
    router.replace(homeFor(r.me, next));
  });
  if (challenge) {
    return (
      <>
        <SecondFactorStep token={challenge} onDone={finish} />
        <p className="mt-4 text-center text-base text-fg-muted">
          <button type="button" onClick={() => { setChallenge(null); setPassword(''); }} className="text-primary hover:underline">{t('backToSignIn')}</button>
        </p>
      </>
    );
  }
  return (
    <FormShell
      title={t('signInTitle')}
      error={general}
      footer={<>{t('noAccount')} <Link href="/sign-up" className="font-medium text-primary hover:underline">{t('signUp')}</Link></>}
    >
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label={t('email')} error={fieldErrors.email}>
          {(id) => <Input id={id} type="email" autoComplete="email webauthn" required value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!fieldErrors.email} />}
        </Field>
        <SsoDiscovery email={email} />
        <Field label={t('password')} error={fieldErrors.password}>
          {(id) => <Input id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!fieldErrors.password} />}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy}>{t('signIn')}</Button>
      </form>
      <div className="mt-3 flex flex-col gap-2">
        <p className="text-center text-sm text-fg-muted">{t('or')}</p>
        <PasskeyButton email={email || undefined} onDone={finish} />
      </div>
    </FormShell>
  );
}

export function SignUpForm() {
  const t = useTranslations('auth');
  const { signUp } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [v, setV] = useState({ name: '', email: '', password: '', workspaceName: '' });
  useRedirectIfAuthed();
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));
  const { busy, submit, fieldErrors, general } = useSubmit(async () => {
    const me = await signUp({ ...v, workspaceName: v.workspaceName || undefined });
    router.replace(homeFor(me, next));
  });
  return (
    <FormShell
      title={t('signUpTitle')}
      error={general}
      footer={<>{t('haveAccount')} <Link href="/sign-in" className="font-medium text-primary hover:underline">{t('signIn')}</Link></>}
    >
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label={t('name')} error={fieldErrors.name}>
          {(id) => <Input id={id} autoComplete="name" required value={v.name} onChange={set('name')} aria-invalid={!!fieldErrors.name} />}
        </Field>
        <Field label={t('email')} error={fieldErrors.email}>
          {(id) => <Input id={id} type="email" autoComplete="email" required value={v.email} onChange={set('email')} aria-invalid={!!fieldErrors.email} />}
        </Field>
        <Field label={t('password')} hint={t('passwordHint')} error={fieldErrors.password}>
          {(id) => <Input id={id} type="password" autoComplete="new-password" required minLength={8} value={v.password} onChange={set('password')} aria-invalid={!!fieldErrors.password} />}
        </Field>
        <Field label={t('workspaceName')} error={fieldErrors.workspaceName}>
          {(id) => <Input id={id} value={v.workspaceName} onChange={set('workspaceName')} />}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy}>{t('createAccount')}</Button>
      </form>
    </FormShell>
  );
}

const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function CreateWorkspaceForm() {
  const t = useTranslations('auth');
  const { createWorkspace, state, signOut } = useAuth();
  const router = useRouter();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/sign-in?next=/create-workspace');
  }, [state, router]);
  const { busy, submit, fieldErrors, general } = useSubmit(async () => {
    const m = await createWorkspace({ name, slug });
    router.replace(`/${m.slug}`);
  });
  return (
    <FormShell
      title={t('createWorkspaceTitle')}
      error={general}
      footer={<button type="button" onClick={() => void signOut()} className="text-primary hover:underline">{t('signOut')}</button>}
    >
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label={t('workspaceName')} error={fieldErrors.name}>
          {(id) => (
            <Input id={id} required value={name} onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)); }} aria-invalid={!!fieldErrors.name} />
          )}
        </Field>
        <Field label={t('workspaceUrl')} hint={t('workspaceUrlHint')} error={fieldErrors.slug}>
          {(id) => <Input id={id} required value={slug} onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }} aria-invalid={!!fieldErrors.slug} />}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!name || !slug}>{t('createWorkspace')}</Button>
      </form>
    </FormShell>
  );
}
