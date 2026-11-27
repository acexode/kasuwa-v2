'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { startRegistration } from '@simplewebauthn/browser';
import { Badge, Banner, Button, Card, Field, Input } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useAction, useData } from './use-s1';

type Status = { totpEnabled: boolean; backupCodesRemaining: number; passkeys: number; smsPhone: string | null };
type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
type Session = { id: string; userAgent: string | null; ip: string | null; lastActiveAt: string; current: boolean };

function Qr({ uri }: { uri: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { void QRCode.toDataURL(uri, { margin: 1, width: 192 }).then(setSrc); }, [uri]);
  return src ? <img src={src} alt="QR code" width={192} height={192} /> : null;
}

function TwoFactor() {
  const t = useTranslations('access');
  const status = useData<Status>('/me/security/2fa');
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const begin = useAction(async () => setSetup((await api.post<{ data: { secret: string; otpauthUri: string } }>('/me/security/2fa/setup')).data));
  const confirm = useAction(async () => { setCodes((await api.post<{ data: { backupCodes: string[] } }>('/me/security/2fa/confirm', { code })).data.backupCodes); setSetup(null); setCode(''); });
  const regen = useAction(async () => setCodes((await api.post<{ data: { backupCodes: string[] } }>('/me/security/2fa/backup-codes', { code })).data.backupCodes));
  const disable = useAction(() => api.post('/me/security/2fa/disable', { code }), () => setCode(''));
  const on = status.data?.totpEnabled;
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-2"><h2 className="font-semibold">{t('profile.2fa')}</h2><Badge tone={on ? 'primary' : 'neutral'}>{on ? t('profile.on') : t('profile.off')}</Badge></div>
      {codes && (
        <Banner tone="warning" title={t('profile.saveCodes')}>
          <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
        </Banner>
      )}
      {!on && !setup && <div><Button variant="primary" onClick={() => begin.mutate()}>{t('profile.setup')}</Button></div>}
      {setup && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-fg-muted">{t('profile.scan')}</p>
          <Qr uri={setup.otpauthUri} />
          <code className="text-sm">{setup.secret}</code>
          <Field label={t('profile.code')}>{(id) => <Input id={id} inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
          <Button variant="primary" disabled={code.length !== 6} onClick={() => confirm.mutate()}>{t('profile.confirm')}</Button>
        </div>
      )}
      {on && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-fg-muted">{t('profile.codesLeft', { count: status.data?.backupCodesRemaining ?? 0 })}</p>
          <Field label={t('profile.codeToManage')}>{(id) => <Input id={id} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={!code} onClick={() => regen.mutate()}>{t('profile.newCodes')}</Button>
            <Button variant="danger" disabled={!code} onClick={() => disable.mutate()}>{t('profile.disable')}</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Passkeys() {
  const t = useTranslations('access');
  const list = useData<Passkey[]>('/me/security/passkeys');
  const add = useAction(async () => {
    const opts = (await api.post<{ data: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('/me/security/passkeys/options')).data;
    const response = await startRegistration({ optionsJSON: opts });
    await api.post('/me/security/passkeys', { response, name: navigator.platform || 'Passkey' });
  }, () => notify.success(t('profile.passkeyAdded')));
  const remove = useAction((id: string) => api.delete(`/me/security/passkeys/${id}`));
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="font-semibold">{t('profile.passkeys')}</h2>
      {(list.data ?? []).map((p) => (
        <div key={p.id} className="flex items-center gap-2"><span className="flex-1">{p.name}</span><Button size="sm" variant="ghost" onClick={() => remove.mutate(p.id)}>{t('sso.remove')}</Button></div>
      ))}
      <div><Button variant="secondary" loading={add.isPending} onClick={() => add.mutate()}>{t('profile.addPasskey')}</Button></div>
    </Card>
  );
}

function Sessions() {
  const t = useTranslations('access');
  const list = useData<Session[]>('/me/security/sessions');
  const revoke = useAction((id: string) => api.delete(`/me/security/sessions/${id}`));
  const others = useAction(() => api.post('/me/security/sessions/revoke-others'));
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="font-semibold">{t('profile.sessions')}</h2>
      {(list.data ?? []).map((s) => (
        <div key={s.id} className="flex items-center gap-2 text-sm">
          <span className="flex-1 truncate">{s.userAgent ?? '?'} · {s.ip ?? ''} {s.current && <Badge tone="primary">{t('profile.current')}</Badge>}</span>
          {!s.current && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(s.id)}>{t('profile.revoke')}</Button>}
        </div>
      ))}
      <div><Button variant="secondary" onClick={() => others.mutate()}>{t('profile.revokeOthers')}</Button></div>
    </Card>
  );
}

export function ProfileSecurityPage() {
  const t = useTranslations('access');
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('profile.title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('profile.title')}</h1>
      <TwoFactor />
      <Passkeys />
      <Sessions />
    </div>
  );
}
