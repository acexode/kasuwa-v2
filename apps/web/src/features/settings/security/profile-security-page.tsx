'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import { startRegistration } from '@simplewebauthn/browser';
import { ApiIcon, Banner, Button, CallIcon, CheckIcon, Checkbox, Dialog, ExitIcon, GlobeTimezoneIcon, LockIcon, PasskeyIcon, PlusIcon, ShieldCheckIcon, WarningIcon, cn } from '@kasuwa/ui';
import { Pill, relPrimary, relRowBtn } from '@/features/relay/relay-ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { useMyProfile } from '../profile/use-profile';
import { AsideCard, Labelled, YouInput } from '../you-ui';
import { SmsMethod } from './sms-method';
import { useAction, useData } from './use-s1';

type Status = { totpEnabled: boolean; backupCodesRemaining: number; passkeys: number; smsPhone: string | null; smsEnabled?: boolean; smsVerified?: boolean };
type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
type Session = { id: string; userAgent: string | null; ip: string | null; lastActiveAt: string; createdAt: string; current: boolean };
type Attempt = { ip: string | null; user_agent: string | null; success: boolean; reason: string | null; created_at: string };

function Qr({ uri }: { uri: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { void QRCode.toDataURL(uri, { margin: 1, width: 192 }).then(setSrc); }, [uri]);
  return src ? <img src={src} alt="QR code" width={192} height={192} /> : null;
}

/** "Chrome on Windows" from a user agent; anything that is not a browser is a script or API client. Pure, exported for tests. */
export function describeAgent(ua: string | null): { kind: 'browser' | 'phone' | 'script'; browser: string; os: string } {
  const s = ua ?? '';
  if (!/Mozilla|Opera/i.test(s)) return { kind: 'script', browser: '', os: '' };
  const browser = /Edg\//.test(s) ? 'Edge' : /Firefox\//.test(s) ? 'Firefox' : /(Chrome|CriOS)\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad|iOS/.test(s) ? 'iOS' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '';
  return { kind: /Android|iPhone|iPad/.test(s) ? 'phone' : 'browser', browser, os };
}

/** Maps the four protections to a ring score. Pure, exported for tests. */
export function protectionScore(s: Status | undefined, passwordSet = true): number {
  if (!s) return 0;
  return [passwordSet, s.totpEnabled, s.passkeys > 0, s.totpEnabled && s.backupCodesRemaining > 0].filter(Boolean).length;
}

function Ring({ score }: { score: number }) {
  const r = 32;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative flex size-[72px] flex-none items-center justify-center" role="img" aria-label={`${score}/4`}>
      <svg width="72" height="72" viewBox="0 0 72 72" className="-rotate-90" aria-hidden>
        <circle cx="36" cy="36" r={r} fill="none" strokeWidth="6" stroke="var(--k-seg-track)" />
        <circle cx="36" cy="36" r={r} fill="none" strokeWidth="6" strokeLinecap="round" stroke={score === 4 ? 'var(--k-jade)' : 'var(--k-champagne)'} strokeDasharray={`${(c * score) / 4} ${c}`} />
      </svg>
      <span className="absolute text-[20px] font-semibold tabular-nums tracking-[-0.02em]">{score}/4</span>
    </span>
  );
}

function Check({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[14px]">
      {ok ? <CheckIcon size={14} className="text-jade-text" strokeWidth={3} /> : <WarningIcon size={14} className="text-champagne-text" />}
      <span className="font-medium">{label}</span>
      <span className="text-slate">{value}</span>
    </span>
  );
}

function ChangePassword({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('profile');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [others, setOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && again !== next;
  const short = next.length > 0 && next.length < 8;
  const submit = async () => {
    setBusy(true);
    try {
      await api.post('/me/password', { currentPassword: current, newPassword: next, signOutOthers: others });
      notify.success(t('password.changed'));
      setCurrent(''); setNext(''); setAgain('');
      onOpenChange(false);
    } catch (e) {
      notify.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open} onOpenChange={onOpenChange} title={t('password.title')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{t('email.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!current || next.length < 8 || next !== again} onClick={() => void submit()}>{t('password.submit')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Labelled label={t('password.current')}>{(id) => <YouInput id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}</Labelled>
        <Labelled label={t('password.new')} error={short ? t('password.tooShort') : undefined}>{(id) => <YouInput id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Labelled>
        <Labelled label={t('password.confirm')} error={mismatch ? t('password.mismatch') : undefined}>{(id) => <YouInput id={id} type="password" autoComplete="new-password" aria-invalid={mismatch} value={again} onChange={(e) => setAgain(e.target.value)} />}</Labelled>
        <Checkbox label={t('password.signOutOthers')} checked={others} onCheckedChange={(v) => setOthers(v === true)} />
      </div>
    </Dialog>
  );
}

function MethodCard({ icon, title, badge, children, onClick }: { icon: ReactNode; title: string; badge?: ReactNode; children: ReactNode; onClick?: () => void }) {
  const cls = 'flex flex-col gap-2 rounded-nav p-4 text-left shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus';
  const body = (
    <>
      <span className="flex items-center gap-2 text-[14px] font-semibold">{icon}<span className="min-w-0 flex-1">{title}</span>{badge}</span>
      <span className="text-[13px] leading-normal text-slate">{children}</span>
    </>
  );
  return onClick ? <button type="button" onClick={onClick} className={cn(cls, 'hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus')}>{body}</button> : <div className={cls}>{body}</div>;
}

export function ProfileSecurityPage() {
  const t = useTranslations('access');
  const ty = useTranslations('you.security');
  const tr = useTranslations();
  const f = useFormat();
  const profile = useMyProfile();
  // The API gates answer 403 and the client sends people here with `?required=password|2fa`.
  const required = useSearchParams()?.get('required');
  const status = useData<Status>('/me/security/2fa');
  const passkeys = useData<Passkey[]>('/me/security/passkeys');
  const sessions = useData<Session[]>('/me/security/sessions');
  const activity = useData<Attempt[]>('/me/security/activity');
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const begin = useAction(async () => setSetup((await api.post<{ data: { secret: string; otpauthUri: string } }>('/me/security/2fa/setup')).data));
  const confirm = useAction(async () => { setCodes((await api.post<{ data: { backupCodes: string[] } }>('/me/security/2fa/confirm', { code })).data.backupCodes); setSetup(null); setCode(''); });
  const regen = useAction(async () => setCodes((await api.post<{ data: { backupCodes: string[] } }>('/me/security/2fa/backup-codes', { code })).data.backupCodes));
  const disable = useAction(() => api.post('/me/security/2fa/disable', { code }), () => setCode(''));
  const addPasskey = useAction(async () => {
    const opts = (await api.post<{ data: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('/me/security/passkeys/options')).data;
    const response = await startRegistration({ optionsJSON: opts });
    await api.post('/me/security/passkeys', { response, name: navigator.platform || 'Passkey' });
  }, () => notify.success(t('profile.passkeyAdded')));
  const ask = useConfirm();
  const removePasskey = useAction((id: string) => api.delete(`/me/security/passkeys/${id}`));
  const revoke = useAction((id: string) => api.delete(`/me/security/sessions/${id}`));
  const revokeOthers = useAction(() => api.post('/me/security/sessions/revoke-others'));

  const on = !!status.data?.totpEnabled;
  const score = protectionScore(status.data);
  const changed = profile.data?.passwordChangedAt;
  const groups = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of sessions.data ?? []) {
      const d = describeAgent(s.userAgent);
      const k = `${d.kind}|${d.browser}|${d.os}|${s.current ? 'cur' : (s.ip ?? '')}`;
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return [...m.values()];
  }, [sessions.data]);
  const startSetup = () => { begin.mutate(); document.getElementById('two-factor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const title = score === 4 ? ty('titleFull') : on ? ty('titlePartial') : ty('titlePassword');

  return (
    <SettingsPage
      title={tr('settingsNav.pages.profile-security')}
      description={ty('subtitle')}
      aside={
        <AsideCard title={ty('activityTitle')}>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {(activity.data ?? []).map((a, i) => {
              const d = describeAgent(a.user_agent);
              const where = d.kind === 'script' ? ty('apiClient') : [d.browser, d.os].filter(Boolean).join(' · ');
              return (
                <li key={i} className="flex gap-2.5">
                  {a.success ? <CheckIcon size={14} className="mt-1 flex-none text-jade-text" strokeWidth={3} /> : <WarningIcon size={14} className="mt-1 flex-none text-champagne-text" />}
                  <span className="flex min-w-0 flex-col text-[13px] leading-normal">
                    <span className="text-[14px] font-medium">{a.success ? ty('signedIn', { where }) : ty('failedLogin')}</span>
                    <span className="text-slate">{f.dateTime(a.created_at)}{a.ip ? ` · ${a.ip}` : ''}</span>
                  </span>
                </li>
              );
            })}
            {activity.data?.length === 0 && <li className="text-[13px] text-slate">{ty('noActivity')}</li>}
          </ul>
          <p className="m-0 text-[13px] leading-normal text-slate">{ty('activityHint')}</p>
        </AsideCard>
      }
    >
      {(required === 'password' || required === '2fa') && !(required === '2fa' && (on || (status.data?.passkeys ?? 0) > 0 || !!status.data?.smsEnabled)) && (
        <Banner
          tone="warning"
          title={required === 'password' ? ty('requiredPasswordTitle') : ty('required2faTitle')}
          action={required === 'password'
            ? <button type="button" className={relRowBtn} onClick={() => setPwOpen(true)}>{ty('changePassword')}</button>
            : <button type="button" className={relRowBtn} onClick={startSetup}>{ty('turnOn2fa')}</button>}
        >
          <span className="text-[13px] text-slate-strong">{required === 'password' ? ty('requiredPasswordBody') : ty('required2faBody')}</span>
        </Banner>
      )}

      <section className="flex items-center gap-5 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)] max-sm:flex-col max-sm:items-start">
        <Ring score={score} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 className="m-0 text-[18px] font-semibold tracking-[-0.01em]">{title}</h2>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <Check ok label={ty('password')} value={changed ? ty('changedIn', { when: f.date(changed, 'medium') }) : ''} />
            <Check ok={on} label={ty('twoFactor')} value={on ? ty('on') : ty('off')} />
            <Check ok={(status.data?.passkeys ?? 0) > 0} label={ty('passkey')} value={(status.data?.passkeys ?? 0) > 0 ? ty('passkeysCount', { count: status.data!.passkeys }) : ty('noneYet')} />
            <Check ok={on && (status.data?.backupCodesRemaining ?? 0) > 0} label={ty('recovery')} value={on ? ty('codesLeft', { count: status.data?.backupCodesRemaining ?? 0 }) : ty('comeWith2fa')} />
          </div>
        </div>
        {!on && <button type="button" className={relPrimary} onClick={startSetup}><ShieldCheckIcon size={16} />{ty('turnOn2fa')}</button>}
      </section>

      <SettingsCard>
        <div id="two-factor" className="scroll-mt-6">
          <SettingsBlock title={ty('twoFactorTitle')} description={ty('twoFactorHint')}>
            {codes && (
              <Banner tone="warning" title={t('profile.saveCodes')}>
                <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
              </Banner>
            )}
            <div className="flex items-start gap-3"><Pill tone={on ? 'jade' : 'champagne'}>{on ? ty('on') : ty('off')}</Pill></div>
            <div className="grid grid-cols-[1.4fr_1fr] gap-3 max-sm:grid-cols-1">
              <MethodCard icon={<LockIcon size={16} />} title={ty('authenticator')} badge={!on ? <Pill tone="jade">{ty('recommended')}</Pill> : undefined} onClick={on ? undefined : startSetup}>{ty('authenticatorHint')}</MethodCard>
              <SmsMethod status={status.data} />
            </div>
            {setup && (
              <div className="flex flex-col items-start gap-3">
                <p className="m-0 text-[13px] text-slate">{t('profile.scan')}</p>
                <Qr uri={setup.otpauthUri} />
                <code className="text-sm">{setup.secret}</code>
                <Labelled label={t('profile.code')}>{(id) => <YouInput id={id} inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}</Labelled>
                <Button variant="primary" disabled={!/^\d{6}$/.test(code)} onClick={() => confirm.mutate()}>{t('profile.confirm')}</Button>
              </div>
            )}
            {on && (
              <div className="flex flex-col gap-3">
                <p className="m-0 text-[13px] text-slate">{t('profile.codesLeft', { count: status.data?.backupCodesRemaining ?? 0 })}</p>
                <Labelled label={t('profile.codeToManage')}>{(id) => <YouInput id={id} value={code} onChange={(e) => setCode(e.target.value)} />}</Labelled>
                <div className="flex gap-2">
                  <button type="button" className={relRowBtn} disabled={!code} onClick={() => regen.mutate()}>{t('profile.newCodes')}</button>
                  <Button variant="danger" disabled={!code} onClick={() => disable.mutate()}>{t('profile.disable')}</Button>
                </div>
              </div>
            )}
          </SettingsBlock>
        </div>
        <SettingsBlock title={t('profile.passkeys')} description={ty('passkeysHint')}>
          <div className="flex items-start gap-4">
            <p className="m-0 flex-1 text-[14px] leading-normal text-slate-strong">{ty('passkeysText')}</p>
            <button type="button" className={relRowBtn} disabled={addPasskey.isPending} onClick={() => addPasskey.mutate()}><PlusIcon size={16} />{t('profile.addPasskey')}</button>
          </div>
          {(passkeys.data ?? []).map((p) => (
            <div key={p.id} className="flex items-center gap-3 text-[14px]">
              <PasskeyIcon size={16} className="flex-none text-slate-strong" />
              <span className="flex-1">{p.name}</span>
              <button type="button" className="rounded-nav px-3 py-1 text-[14px] font-medium text-slate-strong hover:bg-seg-track" onClick={async () => { if (await ask({ title: tr('w20b.security.removeConfirm', { name: p.name }), confirmLabel: t('sso.remove'), danger: true })) removePasskey.mutate(p.id); }}>{t('sso.remove')}</button>
            </div>
          ))}
        </SettingsBlock>
        <SettingsBlock title={ty('password')} description={ty('passwordHint')}>
          <div className="flex items-center gap-4">
            <span className="flex flex-1 flex-col">
              <span className="text-[14px] font-medium">{ty('password')}</span>
              <span className="text-[13px] text-slate">{changed ? ty('lastChanged', { when: f.date(changed, 'medium') }) : ''}</span>
            </span>
            <button type="button" className={relRowBtn} onClick={() => setPwOpen(true)}>{ty('changePassword')}</button>
          </div>
        </SettingsBlock>
      </SettingsCard>

      <section className="flex flex-col rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex items-start gap-4 pb-4">
          <span className="flex min-w-0 flex-1 flex-col">
            <h2 className="m-0 text-[16px] font-semibold">{ty('sessionsTitle')}</h2>
            <span className="text-[13px] text-slate">{ty('sessionsSub', { sessions: sessions.data?.length ?? 0, devices: groups.length })}</span>
          </span>
          <button type="button" className={relRowBtn} disabled={revokeOthers.isPending || (sessions.data?.length ?? 0) < 2} onClick={() => revokeOthers.mutate()}><ExitIcon size={16} />{t('profile.revokeOthers')}</button>
        </div>
        {groups.map((g) => {
          const s = g[0]!;
          const d = describeAgent(s.userAgent);
          const more = g.length - 1;
          const Icon = d.kind === 'script' ? ApiIcon : d.kind === 'phone' ? CallIcon : GlobeTimezoneIcon;
          return (
            <div key={s.id} className="flex items-center gap-3 border-t border-divider py-3">
              <span className="flex size-9 flex-none items-center justify-center rounded-nav bg-surface-sunken text-slate-strong"><Icon size={16} /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-semibold">{d.kind === 'script' ? ty('apiClient') : [d.browser, d.os].filter(Boolean).join(' on ')}</span>
                <span className="truncate text-[13px] text-slate">{[s.ip, more > 0 ? ty('moreSessions', { count: more }) : ''].filter(Boolean).join(' · ')}</span>
              </span>
              {s.current ? (
                <>
                  <span className="text-[13px] text-slate">{ty('activeNow')}</span>
                  <Pill tone="jade">{t('profile.current')}</Pill>
                </>
              ) : (
                <>
                  <span className="text-[13px] text-slate">{f.relative(s.lastActiveAt)}</span>
                  <button type="button" className="rounded-nav px-3 py-1 text-[14px] font-medium text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus" onClick={() => g.forEach((x) => revoke.mutate(x.id))}>{t('profile.revoke')}</button>
                </>
              )}
            </div>
          );
        })}
      </section>
      <ChangePassword open={pwOpen} onOpenChange={setPwOpen} />
    </SettingsPage>
  );
}
