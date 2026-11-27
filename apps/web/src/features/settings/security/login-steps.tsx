'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { startAuthentication } from '@simplewebauthn/browser';
import { Banner, Button, Field, Input } from '@kasuwa/ui';
import { api, ApiError, setAccessToken } from '@/lib/api';

type Tokens = { accessToken: string };

/**
 * Login second step. The sign-in form renders this when `POST /auth/login` answers 202 with
 * `{ challenge: { type: '2fa', token } }`; `onDone` receives control after the access token is stored.
 */
export function SecondFactorStep({ token, onDone }: { token: string; onDone: () => void | Promise<void> }) {
  const t = useTranslations('access');
  const [code, setCode] = useState('');
  const [method, setMethod] = useState<'totp' | 'sms'>('totp');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? (e.detail ?? e.title) : String(e)); } finally { setBusy(false); }
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api.post<Tokens>('/auth/2fa/verify', { token, code, method }); setAccessToken(r.accessToken); await onDone(); }); }}>
      <h2 className="text-lg font-semibold">{t('login.twoFactor')}</h2>
      {error && <Banner tone="danger">{error}</Banner>}
      <Field label={method === 'sms' ? t('login.smsCode') : t('login.authCode')} hint={t('login.backupHint')}>
        {(id) => <Input id={id} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      <Button type="submit" variant="primary" loading={busy} disabled={!code}>{t('login.verify')}</Button>
      <button type="button" className="text-sm text-primary hover:underline"
        onClick={() => void run(async () => { await api.post('/auth/2fa/sms', { token }); setMethod('sms'); })}>{t('login.sendSms')}</button>
    </form>
  );
}

/** Passkey sign-in button for the login page. */
export function PasskeyButton({ email, onDone }: { email?: string; onDone: () => void | Promise<void> }) {
  const t = useTranslations('access');
  const [busy, setBusy] = useState(false);
  return (
    <Button variant="secondary" loading={busy} onClick={async () => {
      setBusy(true);
      try {
        const o = (await api.post<{ data: { options: Parameters<typeof startAuthentication>[0]['optionsJSON']; challengeId: string } }>('/auth/passkeys/options', { email })).data;
        const response = await startAuthentication({ optionsJSON: o.options });
        const r = await api.post<Tokens>('/auth/passkeys/login', { challengeId: o.challengeId, response });
        setAccessToken(r.accessToken);
        await onDone();
      } catch { /* cancelled or failed: stay on the form */ } finally { setBusy(false); }
    }}>{t('login.passkey')}</Button>
  );
}

/** Shows "Continue with <IdP>" when the typed email's domain has single sign-on configured (checked as the user types). */
export function SsoDiscovery({ email }: { email: string }) {
  const t = useTranslations('access');
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!/^[^@s]+@[^@s]+.[^@s]+$/.test(email)) { setProviders([]); return; }
    let live = true;
    const timer = setTimeout(async () => {
      const r = await api.get<{ data: { providers: { id: string; name: string }[] } }>('/auth/sso/discover', { query: { email } }).catch(() => null);
      if (live) setProviders(r?.data.providers ?? []);
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [email]);
  if (providers.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {providers.map((p) => <a key={p.id} className="rounded-md border border-border p-2 text-center hover:bg-surface-sunken" href={`/api/v1/auth/sso/${p.id}/start`}>{t('login.continueWith', { name: p.name })}</a>)}
    </div>
  );
}
