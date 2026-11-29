'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Avatar, Badge, Banner, Button, Card, Field, Input } from '@kasuwa/ui';
import { api, ApiError } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { fileToAvatar } from './avatar';
import { PhonePrompt } from '@/features/notifications/preferences-page';
import { useCancelEmailChange, useEmailChange, useMyProfile, useRequestEmailChange, useUpdateProfile } from './use-profile';

/** "Mary Ann" becomes two given names. Any number is fine; none beyond the first word is required. */
export const splitGiven = (s: string) => s.trim().split(/\s+/).filter(Boolean);

function PictureCard() {
  const t = useTranslations('profile');
  const { data } = useMyProfile();
  const update = useUpdateProfile();
  const input = useRef<HTMLInputElement>(null);
  const pick = async (file?: File) => {
    if (!file) return;
    try {
      const avatarUrl = await fileToAvatar(file);
      await update.mutateAsync({ avatarUrl });
      notify.success(t('saved'));
    } catch (e) {
      notify.error(e instanceof Error && ['type', 'size'].includes(e.message) ? t(`avatar.${e.message}`) : e);
    }
  };
  return (
    <Card className="flex items-center gap-4">
      <Avatar name={data?.name || data?.email || '?'} src={data?.avatarUrl} size="lg" />
      <div className="flex flex-1 flex-col gap-1">
        <h2 className="font-semibold">{t('avatar.title')}</h2>
        <p className="text-sm text-fg-muted">{t('avatar.hint')}</p>
        <div className="flex gap-2">
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={t('avatar.upload')} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          <Button variant="secondary" onClick={() => input.current?.click()}>{t('avatar.upload')}</Button>
          {data?.avatarUrl && <Button variant="ghost" onClick={() => update.mutate({ avatarUrl: null }, { onSuccess: () => notify.success(t('saved')) })}>{t('avatar.remove')}</Button>}
        </div>
      </div>
    </Card>
  );
}

function NameCard() {
  const t = useTranslations('profile');
  const { data } = useMyProfile();
  const update = useUpdateProfile();
  const [given, setGiven] = useState('');
  const [family, setFamily] = useState('');
  const [display, setDisplay] = useState('');
  useEffect(() => {
    if (!data) return;
    setGiven(data.givenNames.join(' '));
    setFamily(data.familyName ?? '');
    setDisplay(data.name);
  }, [data]);
  const structuredName = [...splitGiven(given), family.trim()].filter(Boolean).join(' ');
  const structuredChanged = !!data && (given !== data.givenNames.join(' ') || family !== (data.familyName ?? ''));
  const dirty = structuredChanged || (!!data && display !== data.name);
  const submit = () =>
    update.mutate(
      // Editing the structured parts re-derives the display name unless the display name itself was edited.
      { givenNames: splitGiven(given), familyName: family.trim() || null, name: structuredChanged && display === data?.name ? structuredName || display : display },
      { onSuccess: () => notify.success(t('saved')), onError: (e) => notify.error(e) },
    );
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">{t('name.title')}</h2>
      <Field label={t('name.given')} hint={t('name.givenHint')}>{(id) => <Input id={id} value={given} onChange={(e) => setGiven(e.target.value)} />}</Field>
      <Field label={t('name.family')} hint={t('name.familyHint')}>{(id) => <Input id={id} value={family} onChange={(e) => setFamily(e.target.value)} />}</Field>
      <Field label={t('name.display')} hint={t('name.displayHint')}>{(id) => <Input id={id} value={display} onChange={(e) => setDisplay(e.target.value)} />}</Field>
      <div><Button variant="primary" disabled={!dirty || !display.trim() || update.isPending} onClick={submit}>{t('save')}</Button></div>
    </Card>
  );
}

const PHONE = /^\+[1-9]\d{7,14}$/;

/** The number WhatsApp notifications are sent to. The anchor lets Settings link straight here. */
function PhoneCard() {
  const t = useTranslations('profile');
  const { data } = useMyProfile();
  const update = useUpdateProfile();
  const [phone, setPhone] = useState('');
  useEffect(() => { if (data) setPhone(data.phone ?? ''); }, [data]);
  const clean = phone.replace(/[\s()-]/g, '');
  const bad = clean !== '' && !PHONE.test(clean);
  const dirty = !!data && clean !== (data.phone ?? '');
  return (
    <Card id="phone" className="flex flex-col gap-3 scroll-mt-4">
      <h2 className="font-semibold">{t('phone.title')}</h2>
      <PhonePrompt link={false} />
      <Field label={t('phone.label')} hint={t('phone.hint')} error={bad ? t('phone.invalid') : undefined}>
        {(id) => <Input id={id} type="tel" autoComplete="tel" inputMode="tel" placeholder="+2348012345678" value={phone} onChange={(e) => setPhone(e.target.value)} />}
      </Field>
      <div><Button variant="primary" disabled={!dirty || bad || update.isPending} onClick={() => update.mutate({ phone: clean || null }, { onSuccess: () => notify.success(t('saved')), onError: (e) => notify.error(e) })}>{t('phone.save')}</Button></div>
    </Card>
  );
}

function EmailCard() {
  const t = useTranslations('profile');
  const { data } = useMyProfile();
  const pending = useEmailChange();
  const request = useRequestEmailChange();
  const cancel = useCancelEmailChange();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const submit = async () => {
    try {
      const r = await request.mutateAsync({ newEmail: email, currentPassword: password });
      notify.success(t('email.sent', { email: r.newEmail }));
      setOpen(false); setEmail(''); setPassword('');
    } catch (e) {
      notify.error(e instanceof ApiError && e.status === 429 ? t('email.tooMany') : e);
    }
  };
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">{t('email.title')}</h2>
        {data && <Badge tone={data.emailVerifiedAt ? 'primary' : 'neutral'}>{data.emailVerifiedAt ? t('email.verified') : t('email.unverified')}</Badge>}
      </div>
      <Input value={data?.email ?? ''} readOnly aria-label={t('email.title')} />
      <p className="text-sm text-fg-muted">{t('email.hint')}</p>
      {pending.data && (
        <Banner tone="info" action={<Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => void cancel.mutateAsync().then(() => notify.success(t('email.cancelled'))).catch((e) => notify.error(e))}>{t('email.cancelPending')}</Button>}>
          {t('email.pending', { email: pending.data.newEmail, when: new Date(pending.data.expiresAt).toLocaleString() })}
        </Banner>
      )}
      {open ? (
        <div className="flex flex-col gap-2">
          <Field label={t('email.newEmail')}>{(id) => <Input id={id} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Field label={t('email.password')}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
          <div className="flex gap-2">
            <Button variant="primary" loading={request.isPending} disabled={!email || !password} onClick={() => void submit()}>{t('email.send')}</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('email.cancel')}</Button>
          </div>
        </div>
      ) : (
        <div><Button variant="secondary" onClick={() => setOpen(true)}>{t('email.change')}</Button></div>
      )}
    </Card>
  );
}

function PasswordCard() {
  const t = useTranslations('profile');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [others, setOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && again !== next;
  const submit = async () => {
    setBusy(true);
    try {
      await api.post('/me/password', { currentPassword: current, newPassword: next, signOutOthers: others });
      notify.success(t('password.changed'));
      setCurrent(''); setNext(''); setAgain('');
    } catch (e) {
      notify.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">{t('password.title')}</h2>
      <Field label={t('password.current')}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
      <Field label={t('password.new')}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
      <Field label={t('password.confirm')} error={mismatch ? t('password.mismatch') : undefined}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}</Field>
      <label className="flex items-center gap-2 text-base">
        <input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />
        {t('password.signOutOthers')}
      </label>
      <div><Button variant="primary" disabled={busy || !current || !next || next !== again} onClick={() => void submit()}>{t('password.submit')}</Button></div>
    </Card>
  );
}

function LinksCard() {
  const t = useTranslations('profile');
  const { tenant } = useParams<{ tenant: string }>();
  const links = [
    ['security', `/${tenant}/settings/profile/security`],
    ['apiKeys', `/${tenant}/settings/api-keys`],
    ['accounts', `/${tenant}/settings/accounts`],
    ['notifications', `/${tenant}/settings/notifications`],
  ] as const;
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="font-semibold">{t('links.title')}</h2>
      <ul className="flex flex-col gap-1">
        {links.map(([k, href]) => (
          <li key={k}><Link className="text-primary-fg hover:underline" href={href}>{t(`links.${k}`)}</Link><span className="text-sm text-fg-muted"> · {t(`links.${k}Hint`)}</span></li>
        ))}
      </ul>
    </Card>
  );
}

export function ProfilePage() {
  const t = useTranslations('profile');
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <PictureCard />
      <NameCard />
      <EmailCard />
      <PhoneCard />
      <PasswordCard />
      <LinksCard />
    </div>
  );
}
