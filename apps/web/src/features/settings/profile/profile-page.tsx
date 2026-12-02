'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { Avatar, Banner, Button, EditPencilIcon, EmailIcon, GlobeMeridianIcon, ImageIcon, MultiSelect, TimeClockIcon } from '@kasuwa/ui';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PhonePrompt } from '@/features/notifications/preferences-page';
import { Pill, relRowBtn } from '@/features/relay/relay-ui';
import { notify } from '@/shell/notify';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { AsideCard, AsideNote, Disc, Labelled, LabelledSelect, YouInput, fieldCls } from '../you-ui';
import { fileToAvatar } from './avatar';
import { useCancelEmailChange, useEmailChange, useMyProfile, useRequestEmailChange, useUpdateProfile, type ProfilePatch } from './use-profile';

/** "Mary Ann" becomes two given names. Any number is fine; none beyond the first word is required. */
export const splitGiven = (s: string) => s.trim().split(/\s+/).filter(Boolean);

const PHONE = /^\+[1-9]\d{7,14}$/;
const DIAL = '+234';
const LANGS = ['en', 'fr', 'pcm', 'ha', 'yo', 'ig'] as const;
/** Working-hours presets: days, from, to. The stored value is the triple, so a custom one saved elsewhere still shows. */
const HOURS = ['weekdays|08:00|17:00', 'weekdays|09:00|18:00', 'everyday|08:00|20:00', 'weekends|10:00|16:00'] as const;

/** Splits a stored number into the +234 chip and the rest the field shows. Pure, exported for tests. */
export function splitPhone(full: string): { dial: string; rest: string } {
  const clean = full.replace(/[\s()-]/g, '');
  return clean.startsWith(DIAL) ? { dial: DIAL, rest: clean.slice(DIAL.length) } : { dial: '', rest: clean };
}
/** Joins what was typed back into an international number: a leading + stays as typed, otherwise +234 is assumed. */
export function joinPhone(dial: string, typed: string): string {
  const clean = typed.replace(/[\s()-]/g, '');
  if (!clean) return '';
  if (clean.startsWith('+')) return clean;
  return `${dial || DIAL}${clean.replace(/^0+/, '')}`;
}

type Draft = { given: string; family: string; display: string; pronunciation: string; jobTitle: string; languages: string[]; hours: string; phone: string };
const EMPTY: Draft = { given: '', family: '', display: '', pronunciation: '', jobTitle: '', languages: [], hours: HOURS[0], phone: '' };

function EmailRow() {
  const t = useTranslations('profile');
  const ty = useTranslations('you.profile');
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
    <SettingsBlock title={t('email.title')} description={ty('emailHint')}>
      <div className="flex items-center gap-3 rounded-nav px-4 py-3 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
        <EmailIcon size={16} className="flex-none text-slate-strong" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14px] font-medium">{data?.email ?? ''}</span>
          <span className="text-[12px] text-slate">{ty('emailUse')}</span>
        </span>
        {data && <Pill tone={data.emailVerifiedAt ? 'jade' : 'champagne'}>{data.emailVerifiedAt ? t('email.verified') : t('email.unverified')}</Pill>}
        <button type="button" aria-label={t('email.change')} title={t('email.change')} onClick={() => setOpen((o) => !o)} className="flex size-8 flex-none items-center justify-center rounded-nav text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus">
          <EditPencilIcon size={18} />
        </button>
      </div>
      {pending.data && (
        <Banner tone="info" action={<Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => void cancel.mutateAsync().then(() => notify.success(t('email.cancelled'))).catch((e) => notify.error(e))}>{t('email.cancelPending')}</Button>}>
          {t('email.pending', { email: pending.data.newEmail, when: new Date(pending.data.expiresAt).toLocaleString() })}
        </Banner>
      )}
      {open && (
        <div className="flex flex-col gap-3">
          <Labelled label={t('email.newEmail')}>{(id) => <YouInput id={id} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Labelled>
          <Labelled label={t('email.password')}>{(id) => <YouInput id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Labelled>
          <div className="flex gap-2">
            <Button variant="primary" loading={request.isPending} disabled={!email || !password} onClick={() => void submit()}>{t('email.send')}</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('email.cancel')}</Button>
          </div>
        </div>
      )}
    </SettingsBlock>
  );
}

function PhotoRow() {
  const t = useTranslations('profile');
  const ty = useTranslations('you.profile');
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
  const name = data?.name || data?.email || '?';
  return (
    <SettingsBlock title={ty('photo')} description={ty('photoHint')}>
      <div className="flex items-center gap-4">
        {data?.avatarUrl ? <Avatar name={name} src={data.avatarUrl} className="size-16 text-[24px]" /> : <Disc name={name} size={64} />}
        <span className="flex flex-col gap-2">
          <span className="flex gap-2">
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={t('avatar.upload')} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" className={relRowBtn} onClick={() => input.current?.click()}><ImageIcon size={16} />{t('avatar.upload')}</button>
            {data?.avatarUrl && (
              <button type="button" className="inline-flex h-8 items-center rounded-nav px-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus" onClick={() => update.mutate({ avatarUrl: null }, { onSuccess: () => notify.success(t('saved')) })}>{t('avatar.remove')}</button>
            )}
          </span>
          <span className="text-[12px] text-slate">{ty('photoSpec')}</span>
        </span>
      </div>
    </SettingsBlock>
  );
}

/** Teammate-facing card and the signature preview; both follow the draft so the effect of an edit is visible before saving. */
function Previews({ d, email, tz, workspace }: { d: Draft; email: string; tz: string; workspace: string }) {
  const ty = useTranslations('you.profile');
  const tl = useTranslations('you.langs');
  const time = useMemo(() => {
    try { return userDateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date()); } catch { return ''; }
  }, [tz]);
  const city = tz.split('/').pop()?.replace(/_/g, ' ') ?? tz;
  const name = d.display || email;
  return (
    <>
      <AsideCard title={ty('seenTitle')}>
        <div className="flex flex-col gap-3 rounded-menu bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring),0_8px_24px_rgb(var(--k-shadow-color)/0.08)]">
          <div className="flex items-center gap-3">
            <Disc name={name} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-semibold">{name}</span>
              {d.jobTitle ? <span className="text-[13px] text-slate">{d.jobTitle}</span> : null}
            </span>
          </div>
          <div className="flex flex-col gap-1.5 text-[13px] text-slate-strong">
            <span className="flex items-center gap-2"><TimeClockIcon size={14} className="flex-none text-slate" />{ty('availableAt', { time, city })}</span>
            {d.languages.length > 0 && <span className="flex items-center gap-2"><GlobeMeridianIcon size={14} className="flex-none text-slate" />{d.languages.map((l) => tl(l as 'en')).join(', ')}</span>}
            <span className="flex items-center gap-2"><EmailIcon size={14} className="flex-none text-slate" />{email}</span>
          </div>
        </div>
      </AsideCard>
      <AsideCard title={ty('signatureTitle')}>
        <div className="flex flex-col gap-0.5 rounded-menu bg-surface-sunken p-4 text-[13px] leading-normal">
          <span className="font-semibold">— {name}</span>
          <span className="text-slate-strong">{[d.jobTitle, workspace].filter(Boolean).join(', ')}</span>
          {d.phone ? <span className="text-slate-strong">{d.phone}</span> : null}
        </div>
      </AsideCard>
    </>
  );
}

export function ProfilePage() {
  const t = useTranslations('profile');
  const ty = useTranslations('you.profile');
  const tl = useTranslations('you.langs');
  const th = useTranslations('you.hours');
  const { tenant } = useParams<{ tenant: string }>();
  const { state } = useAuth();
  const workspace = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  const { data } = useMyProfile();
  const update = useUpdateProfile();
  const base = useMemo<Draft | null>(() => {
    if (!data) return null;
    const p = data.preferences.profile;
    const wh = p?.workingHours;
    return {
      given: data.givenNames.join(' '), family: data.familyName ?? '', display: data.name, pronunciation: p?.pronunciation ?? '', jobTitle: p?.jobTitle ?? '',
      languages: p?.languages ?? [], hours: wh?.days && wh.from && wh.to ? `${wh.days}|${wh.from}|${wh.to}` : HOURS[0], phone: data.phone ?? '',
    };
  }, [data]);
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const d: Draft = { ...(base ?? EMPTY), ...edits };
  const set = <K extends keyof Draft>(k: K) => (v: Draft[K]) => setEdits((e) => ({ ...e, [k]: v }));
  const changed = base ? (Object.keys(edits) as (keyof Draft)[]).filter((k) => JSON.stringify(edits[k]) !== JSON.stringify(base[k])) : [];
  const phoneClean = d.phone.replace(/[\s()-]/g, '');
  const phoneBad = phoneClean !== '' && !PHONE.test(phoneClean);
  const structuredChanged = !!base && (d.given !== base.given || d.family !== base.family);
  const phoneParts = splitPhone(d.phone);

  const save = () => {
    if (!base || phoneBad || !d.display.trim()) return;
    const has = (...ks: (keyof Draft)[]) => ks.some((k) => changed.includes(k));
    const [days, from, to] = d.hours.split('|') as ['weekdays' | 'everyday' | 'weekends', string, string];
    const structuredName = [...splitGiven(d.given), d.family.trim()].filter(Boolean).join(' ');
    // Only what changed is sent, so an edit here never overwrites a value another tab or page just saved.
    const profile: NonNullable<ProfilePatch['preferences']>['profile'] = {
      ...(has('jobTitle') ? { jobTitle: d.jobTitle.trim() } : {}),
      ...(has('pronunciation') ? { pronunciation: d.pronunciation.trim() } : {}),
      ...(has('languages') ? { languages: d.languages } : {}),
      ...(has('hours') ? { workingHours: { days, from, to } } : {}),
    };
    update.mutate(
      {
        ...(has('given', 'family') ? { givenNames: splitGiven(d.given), familyName: d.family.trim() || null } : {}),
        // Editing the structured parts re-derives the display name unless the display name itself was edited.
        ...(has('given', 'family', 'display') ? { name: structuredChanged && d.display === base.display ? structuredName || d.display : d.display } : {}),
        ...(has('phone') ? { phone: phoneClean || null } : {}),
        ...(Object.keys(profile).length ? { preferences: { profile } } : {}),
      },
      { onSuccess: () => { notify.success(t('saved')); setEdits({}); }, onError: (e) => notify.error(e) },
    );
  };

  const hourOptions = [...new Set([d.hours, ...HOURS])].map((v) => {
    const [days, from, to] = v.split('|') as ['weekdays', string, string];
    return { value: v, label: th(days, { from, to }) };
  });

  return (
    <SettingsPage
      title={t('title')}
      description={ty('subtitle')}
      aside={
        <>
          {base && <Previews d={d} email={data?.email ?? ''} tz={data?.timeZone ?? 'Africa/Lagos'} workspace={workspace} />}
          <AsideNote>
            {ty.rich('securityNote', { b: (c) => <b>{c}</b> })}{' '}
            <Link href={`/${tenant}/settings/profile/security`} className="font-medium text-jade-link no-underline hover:underline">{ty('securityLink')}</Link>
          </AsideNote>
        </>
      }
    >
      <SettingsCard>
        <PhotoRow />
        <SettingsBlock title={t('name.title')} description={ty('nameHint')}>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <Labelled label={t('name.given')} hint={ty('givenHint')}>{(id) => <YouInput id={id} value={d.given} onChange={(e) => set('given')(e.target.value)} />}</Labelled>
            <Labelled label={t('name.family')} hint={ty('familyHint')}>{(id) => <YouInput id={id} placeholder={ty('optional')} value={d.family} onChange={(e) => set('family')(e.target.value)} />}</Labelled>
          </div>
          <Labelled label={t('name.display')} hint={ty('displayHint')}>{(id) => <YouInput id={id} value={d.display} onChange={(e) => set('display')(e.target.value)} />}</Labelled>
          <Labelled label={ty('pronunciation')} hint={ty('pronunciationHint')}>{(id) => <YouInput id={id} placeholder={ty('pronunciationExample')} value={d.pronunciation} onChange={(e) => set('pronunciation')(e.target.value)} />}</Labelled>
        </SettingsBlock>
        <SettingsBlock title={ty('work')} description={ty('workHint')}>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <Labelled label={ty('jobTitle')}>{(id) => <YouInput id={id} value={d.jobTitle} onChange={(e) => set('jobTitle')(e.target.value)} />}</Labelled>
            <Labelled label={ty('team')} hint={<Link href={`/${tenant}/settings/teams`} className="text-jade-link no-underline hover:underline">{ty('teamHint')}</Link>}>
              {(id) => <input id={id} readOnly disabled value={ty('teamNone')} className={fieldCls} />}
            </Labelled>
          </div>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <Labelled label={ty('languages')} hint={ty('languagesHint')}>
              {() => <MultiSelect value={d.languages} onValueChange={set('languages')} options={LANGS.map((l) => ({ value: l, label: tl(l) }))} aria-label={ty('languages')} />}
            </Labelled>
            <LabelledSelect label={ty('hours')} hint={ty('hoursHint')} value={d.hours} options={hourOptions} onValueChange={set('hours')} />
          </div>
        </SettingsBlock>
        <EmailRow />
        <SettingsBlock title={t('phone.title')} description={ty('phoneHint')}>
          <div id="phone" className="flex scroll-mt-6 flex-col gap-4">
            <PhonePrompt link={false} />
            <Labelled label={t('phone.label')} hint={t('phone.hint')} error={phoneBad ? t('phone.invalid') : undefined}>
              {(id) => (
                <span className="flex h-10 items-center overflow-hidden rounded-nav bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
                  {phoneParts.dial && <span className="flex h-full items-center border-r border-ring-control px-3 text-[13px] text-slate">NG {phoneParts.dial}</span>}
                  <input
                    id={id} type="tel" autoComplete="tel" inputMode="tel" placeholder={phoneParts.dial ? '803 000 0000' : '+2348012345678'} aria-invalid={phoneBad}
                    value={phoneParts.rest} onChange={(e) => set('phone')(joinPhone(phoneParts.dial, e.target.value))}
                    className="h-full min-w-0 flex-1 bg-transparent px-3 text-[14px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate"
                  />
                </span>
              )}
            </Labelled>
          </div>
        </SettingsBlock>
      </SettingsCard>
      <SaveBar dirty={changed.length > 0} saving={update.isPending} onSave={save} onDiscard={() => setEdits({})} summary={changed.map((k) => ty(`fields.${k}`)).join(', ')} />
    </SettingsPage>
  );
}
