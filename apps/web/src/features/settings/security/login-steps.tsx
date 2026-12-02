'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { startAuthentication } from '@simplewebauthn/browser';
import { Button, PasskeyIcon, ShieldIcon } from '@kasuwa/ui';
import { api, ApiError, setAccessToken } from '@/lib/api';
import { AuthHeading, AuthInput, authLink, authPrimary, authSecondary } from '@/shell/auth/auth-split';

type Tokens = { accessToken: string };

const CODE_LEN = 6;
type Mode = 'code' | 'backup' | 'sms';

/** Six cells over one real input, so paste, autofill and the keyboard all behave like a normal field. */
function CodeCells({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  return (
    <div className="relative flex gap-2">
      {Array.from({ length: CODE_LEN }, (_, i) => {
        const active = !disabled && i === Math.min(value.length, CODE_LEN - 1);
        const look = disabled
          ? 'bg-field text-text-disabled shadow-[inset_0_0_0_1px_var(--k-divider)]'
          : active
            ? 'bg-surface shadow-[inset_0_0_0_1.5px_var(--k-jade)]'
            : 'bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]';
        return (
          <span key={i} aria-hidden className={`flex h-[60px] w-[52px] items-center justify-center rounded-nav font-mono text-2xl ${look}`}>
            {value[i] ?? ''}
          </span>
        );
      })}
      <input
        aria-label={label}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        disabled={disabled}
        value={value}
        maxLength={CODE_LEN}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, CODE_LEN))}
        className="absolute inset-0 w-full cursor-text bg-transparent text-transparent caret-transparent opacity-0 outline-none"
      />
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Login second step. The sign-in form renders this when `POST /auth/login` answers 202 with
 * `{ challenge: { type: '2fa', token } }`; `onDone` receives control after the access token is stored.
 * Six digits submit on their own; a backup code or an SMS code is typed in a normal field.
 */
export function SecondFactorStep({ token, methods, email, onDone, passkey }: { token: string; methods?: { code: boolean; sms: boolean }; email?: string; onDone: () => void | Promise<void>; passkey?: ReactNode }) {
  const t = useTranslations('access');
  const [code, setCode] = useState('');
  const smsOnly = methods ? methods.sms && !methods.code : false;
  const [mode, setMode] = useState<Mode>(smsOnly ? 'sms' : 'code');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [trust, setTrust] = useState(false);
  const left = lockedUntil ? Math.max(0, Math.ceil((lockedUntil - now) / 1000)) : 0;
  const locked = left > 0;
  useEffect(() => {
    if (!lockedUntil) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [lockedUntil]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        setNow(Date.now());
        setLockedUntil(Date.now() + 120_000);
        setCode('');
      } else setError(e instanceof ApiError ? (e.detail ?? e.title) : String(e));
    } finally {
      setBusy(false);
    }
  };
  const sendSms = () => run(async () => { await api.post('/auth/2fa/sms', { token }); setMode('sms'); setCode(''); });
  // Someone whose only method is SMS gets the code without having to ask for it.
  const autoSent = useRef(false);
  useEffect(() => {
    if (smsOnly && !autoSent.current) { autoSent.current = true; void sendSms(); }
  }, [smsOnly]);
  const verify = (value: string) =>
    run(async () => {
      const r = await api.post<Tokens>('/auth/2fa/verify', { token, code: value, method: mode === 'sms' ? 'sms' : 'totp' });
      setAccessToken(r.accessToken);
      await onDone();
    });
  const label = mode === 'sms' ? t('login.smsCode') : mode === 'backup' ? t('login.backupCode') : t('login.authCode');
  const change = (v: string) => {
    setCode(v);
    if (mode === 'code' && v.length === CODE_LEN) void verify(v);
  };
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (code && !locked) void verify(code);
      }}
    >
      <span className="flex size-11 items-center justify-center rounded-control bg-field text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
        <ShieldIcon size={22} />
      </span>
      <AuthHeading
        title={t('login.checkApp')}
        sub={<>{t('login.enterCodeFor')} {email && <strong className="font-semibold text-fg">{email}</strong>}</>}
      />
      {mode === 'code' ? (
        <CodeCells value={code} onChange={change} label={label} disabled={locked} />
      ) : (
        <AuthInput aria-label={label} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} disabled={locked} />
      )}
      {locked && (
        <div role="status" className="flex flex-col gap-1 rounded-r-nav px-3.5 py-3 shadow-[inset_2px_0_0_var(--k-champagne),inset_0_0_0_1px_var(--k-ring)]">
          <span className="text-sm font-semibold">{t('login.tooMany', { minutes: Math.ceil(left / 60) })}</span>
          <span className="text-[13px] leading-normal text-slate-strong">
            {t('login.tooManySub')} <span className="font-mono text-fg">{Math.floor(left / 60)}:{pad(left % 60)}</span>
          </span>
        </div>
      )}
      {error && <p role="alert" className="m-0 text-[13px] text-status-critical-text">{error}</p>}
      <label className={`flex items-center gap-2.5 text-sm ${locked ? 'text-text-disabled' : ''}`}>
        <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} disabled={locked} className="size-4 accent-jade" />
        {t('login.trust')}
      </label>
      {mode !== 'code' && (
        <Button type="submit" variant="primary" loading={busy} disabled={!code || locked} className={authPrimary}>{t('login.verify')}</Button>
      )}
      {passkey}
      <div className="flex gap-[18px] text-sm">
        {(!methods || methods.code) && (mode === 'code' ? (
          <button type="button" className={authLink} onClick={() => { setMode('backup'); setCode(''); }}>{t('login.useBackup')}</button>
        ) : (
          <button type="button" className={authLink} onClick={() => { setMode('code'); setCode(''); }}>{t('login.useApp')}</button>
        ))}
        {(!methods || methods.sms) && (
          <button type="button" className="text-slate-strong hover:underline" onClick={() => void sendSms()}>
            {mode === 'sms' ? t('login.resendSms') : t('login.sendSms')}
          </button>
        )}
      </div>
    </form>
  );
}

/** Passkey sign-in button for the login page. */
export function PasskeyButton({ email, onDone, label }: { email?: string; onDone: () => void | Promise<void>; label?: string }) {
  const t = useTranslations('access');
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      loading={busy}
      leftIcon={<PasskeyIcon size={17} strokeWidth={1.8} className="text-slate-strong" />}
      className={authSecondary}
      onClick={async () => {
        setBusy(true);
        try {
          const o = (await api.post<{ data: { options: Parameters<typeof startAuthentication>[0]['optionsJSON']; challengeId: string } }>('/auth/passkeys/options', { email })).data;
          const response = await startAuthentication({ optionsJSON: o.options });
          const r = await api.post<Tokens>('/auth/passkeys/login', { challengeId: o.challengeId, response });
          setAccessToken(r.accessToken);
          await onDone();
        } catch { /* cancelled or failed: stay on the form */ } finally { setBusy(false); }
      }}
    >
      {label ?? t('login.passkey')}
    </Button>
  );
}

export type SsoProvider = { id: string; name: string };

/** Identity providers whose domain matches the typed email (checked as the user types). */
export function useSsoProviders(email: string) {
  const [providers, setProviders] = useState<SsoProvider[]>([]);
  useEffect(() => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setProviders([]); return; }
    let live = true;
    const timer = setTimeout(async () => {
      const r = await api.get<{ data: { providers: SsoProvider[] } }>('/auth/sso/discover', { query: { email } }).catch(() => null);
      if (live) setProviders(r?.data.providers ?? []);
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [email]);
  return providers;
}

/** "Your workspace uses single sign-on" card plus one primary "Continue with <IdP>" button per provider. */
export function SsoDiscovery({ providers }: { providers: SsoProvider[] }) {
  const t = useTranslations('access');
  if (providers.length === 0) return null;
  return (
    <>
      <div className="flex gap-2.5 rounded-nav bg-field px-3.5 py-3">
        <span className="flex size-8 flex-none items-center justify-center rounded-lg bg-ink text-[11px] font-bold text-fg-on-primary">{providers[0]!.name.slice(0, 2).toUpperCase()}</span>
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold">{t('login.ssoTitle')}</span>
          <span className="text-[13px] text-slate-strong">{t('login.ssoSub', { name: providers.map((p) => p.name).join(', ') })}</span>
        </span>
      </div>
      {providers.map((p) => (
        <a
          key={p.id}
          className="flex h-[46px] items-center justify-center rounded-control bg-jade text-[15px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] hover:bg-jade-deep"
          href={`/api/v1/auth/sso/${p.id}/start`}
        >
          {t('login.continueWith', { name: p.name })}
        </a>
      ))}
    </>
  );
}
