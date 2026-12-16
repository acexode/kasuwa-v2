'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, CheckIcon, DatePicker, DropdownMenu, MoreIcon, PlusIcon, Sheet, WarningIcon, cn } from '@kasuwa/ui';
import { BodyRow, HeadRow, monoCls, relPrimary, relRowBtn, Seg, Surface } from '@/features/relay/relay-ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { SettingsPage } from '../chrome';
import { AsideNote, AttentionBar, LabelledSelect, YouInput, Labelled } from '../you-ui';
import { useAction, useData, type Member, type Role } from './use-s1';
import { ChangeKeyRoleDialog } from './change-key-role';

type Key = { id: string; name: string; roleId: string; hint: string; expiresAt: string | null; revokedAt: string | null; lastUsedAt: string | null; createdAt?: string };

const COLS = 'minmax(0,1.2fr) 168px minmax(0,1fr) 120px 112px 40px';
const DAY = 86_400_000;
const AREAS = ['contacts', 'deals', 'invoices', 'tickets', 'messages'] as const;

/** A role with every record permission and settings access is "full admin". Pure, exported for tests. */
export const isFullAdmin = (r: Pick<Role, 'canReadAll' | 'canCreateAll' | 'canUpdateAll' | 'canSoftDeleteAll' | 'canDestroyAll' | 'canUpdateSettings'> | undefined): boolean =>
  !!r && r.canReadAll && r.canCreateAll && r.canUpdateAll && r.canSoftDeleteAll && r.canDestroyAll && r.canUpdateSettings;

/** Keys that are full admin and idle for three months. A never-used key counts from the day it was made, so a new key is not flagged. Pure, exported for tests. */
export function staleAdminKey(keys: Key[], roles: Role[], now = Date.now()): Key | undefined {
  return keys.find((k) => !k.revokedAt && isFullAdmin(roles.find((r) => r.id === k.roleId)) && now - Date.parse(k.lastUsedAt ?? k.createdAt ?? '') > 90 * DAY);
}

function NewKeySheet({ open, onOpenChange, roles, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; roles: Role[]; onCreated: (token: string) => void }) {
  const t = useTranslations('access');
  const ty = useTranslations('you.keys');
  const f = useFormat();
  const { state } = useAuth();
  const members = useData<Member[]>('/members/admin', open);
  const [name, setName] = useState('');
  const [access, setAccess] = useState<'choose' | 'same'>('choose');
  const [roleId, setRoleId] = useState('');
  const [span, setSpan] = useState<'30' | '90' | '365' | 'custom'>('90');
  const [custom, setCustom] = useState('');
  const mine = members.data?.find((m) => m.userId === state.me?.user.id)?.roleIds[0];
  const chosen = access === 'same' ? (mine ?? roles[0]?.id ?? '') : (roleId || roles[0]?.id || '');
  const role = roles.find((r) => r.id === chosen);
  const expiry = span === 'custom' ? (custom ? new Date(`${custom}T23:59:59`) : null) : new Date(Date.now() + Number(span) * DAY);
  const create = useAction(async () => {
    const r = await api.post<{ data: { token: string } }>('/api-keys', { name, roleId: chosen, expiresAt: expiry ? expiry.toISOString() : null });
    onCreated(r.data.token);
    setName(''); setCustom('');
    onOpenChange(false);
  });
  const read = !!role?.canReadAll;
  const write = !!role?.canUpdateAll && !!role?.canCreateAll;
  const box = (on: boolean, label: string) => (
    <span role="checkbox" aria-checked={on} aria-disabled aria-label={label} className={cn('flex size-[18px] items-center justify-center rounded-[6px]', on ? 'bg-jade text-fg-on-primary' : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]')}>
      {on && <CheckIcon size={12} strokeWidth={3} />}
    </span>
  );
  return (
    <Sheet
      open={open} onOpenChange={onOpenChange} title={ty('newTitle')} subtitle={ty('newSub')} closeLabel={ty('close')} className="!max-w-[480px]"
      footer={
        <div className="flex justify-end gap-2 px-6 py-4">
          <button type="button" className="inline-flex h-9 items-center rounded-nav px-3 text-[14px] font-medium text-slate-strong hover:bg-seg-track" onClick={() => onOpenChange(false)}>{ty('cancel')}</button>
          <Button variant="primary" disabled={!name.trim() || !chosen || (span === 'custom' && !custom)} loading={create.isPending} onClick={() => create.mutate()}>{t('keys.create')}</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('keys.name')} hint={ty('nameHint')}>{(id) => <YouInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{ty('access')}</span>
          <Seg label={ty('access')} value={access} onChange={setAccess} size={32} className="!flex w-full [&>button]:flex-1 [&>button]:justify-center" options={[{ value: 'choose', label: ty('choose') }, { value: 'same', label: ty('same') }]} />
        </div>
        {access === 'choose' && <LabelledSelect label={t('members.role')} value={chosen} onValueChange={setRoleId} options={roles.map((r) => ({ value: r.id, label: r.label }))} />}
        <div className="flex flex-col">
          <div className="grid grid-cols-[minmax(0,1fr)_72px_72px] items-center pb-2 text-[12px] font-medium tracking-[0.06em] text-slate uppercase"><span>{ty('data')}</span><span className="text-center">{ty('read')}</span><span className="text-center">{ty('write')}</span></div>
          {AREAS.map((a) => (
            <div key={a} className="grid min-h-10 grid-cols-[minmax(0,1fr)_72px_72px] items-center border-t border-divider text-[14px]">
              <span>{ty(`areas.${a}`)}</span>
              <span className="flex justify-center">{box(read, `${ty(`areas.${a}`)} ${ty('read')}`)}</span>
              <span className="flex justify-center">{box(write, `${ty(`areas.${a}`)} ${ty('write')}`)}</span>
            </div>
          ))}
          <p className="m-0 pt-2 text-[12px] leading-normal text-slate">{ty('scopeNote', { role: role?.label ?? '' })}</p>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{ty('expires')}</span>
          <Seg label={ty('expires')} value={span} onChange={setSpan} size={32} className="!flex w-full [&>button]:flex-1 [&>button]:justify-center" options={[{ value: '30', label: ty('d30') }, { value: '90', label: ty('d90') }, { value: '365', label: ty('y1') }, { value: 'custom', label: ty('custom') }]} />
          {span === 'custom' && <label><span className="sr-only">{ty('custom')}</span><DatePicker value={custom || null} onValueChange={(d) => { if (!d || d >= new Date().toISOString().slice(0, 10)) setCustom(d ?? ''); }} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={ty('custom')} /></label>}
          {expiry && <span className="text-[12px] text-slate">{ty('expiresOn', { date: f.date(expiry, 'medium') })}</span>}
        </div>
      </div>
    </Sheet>
  );
}

export function ApiKeysPage() {
  const t = useTranslations('access');
  const ty = useTranslations('you.keys');
  const tw = useTranslations('w24a');
  const f = useFormat();
  const keys = useData<Key[]>('/api-keys');
  const roles = useData<Role[]>('/roles');
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [changing, setChanging] = useState<Key | null>(null);
  const revoke = useAction((id: string) => api.delete(`/api-keys/${id}`));
  const active = (keys.data ?? []).filter((k) => !k.revokedAt);
  const stale = staleAdminKey(active, roles.data ?? []);
  const can = (k: Key) => {
    const r = roles.data?.find((x) => x.id === k.roleId);
    return { label: r ? (isFullAdmin(r) ? ty('fullAdmin') : r.label) : '', danger: isFullAdmin(r) };
  };

  return (
    <SettingsPage
      title={t('keys.title')}
      description={ty('subtitle', { count: active.length })}
      wide
      actions={<button type="button" className={relPrimary} onClick={() => setOpen(true)}><PlusIcon size={16} />{ty('new')}</button>}
    >
      {secret && (
        <Banner tone="warning" title={t('keys.copyNow')}>
          <code className="mt-2 block break-all">{secret}</code>
          <Button className="mt-2" size="sm" onClick={() => { void navigator.clipboard.writeText(secret); notify.success(ty('copied')); }}>{t('keys.copy')}</Button>
        </Banner>
      )}
      {stale && (
        <AttentionBar icon={<WarningIcon size={16} />} action={<button type="button" className={relRowBtn} onClick={() => revoke.mutate(stale.id)}>{ty('revokeKey')}</button>}>
          <b className="font-semibold">{ty('staleLead', { name: stale.name })}</b> <span className="text-slate-strong">{ty('staleHint')}</span>
        </AttentionBar>
      )}
      <Surface>
        <div className="overflow-x-auto"><div className="min-w-[760px]">
        <HeadRow cols={COLS}><span>{ty('colName')}</span><span>{ty('colKey')}</span><span>{ty('colCan')}</span><span>{ty('colLast')}</span><span>{ty('colExpires')}</span><span /></HeadRow>
        {active.map((k) => {
          const c = can(k);
          return (
            <BodyRow key={k.id} cols={COLS} min={64}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[14px] font-semibold">{k.name}</span>
                {k.createdAt && <span className="text-[12px] text-slate">{ty('created', { when: f.date(k.createdAt, 'medium') })}</span>}
              </span>
              <span className={cn(monoCls, 'truncate text-slate-strong')}>{k.hint}</span>
              <span className={cn('truncate text-[13px]', c.danger ? 'font-semibold text-status-critical-text' : 'text-slate-strong')}>{c.label}</span>
              <span className="text-[13px] text-slate-strong">{k.lastUsedAt ? f.relative(k.lastUsedAt) : ty('never')}</span>
              <span className={cn('text-[13px]', k.expiresAt ? 'text-slate-strong' : 'font-semibold text-champagne-text')}>{k.expiresAt ? f.date(k.expiresAt, 'medium') : ty('never')}</span>
              <DropdownMenu
                align="end"
                trigger={<button type="button" aria-label={ty('actions')} title={ty('actions')} className="flex size-8 items-center justify-center rounded-nav text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={18} /></button>}
                items={[{ label: tw('keyRole.menu'), onSelect: () => setChanging(k) }, { label: t('keys.revoke'), danger: true, onSelect: () => revoke.mutate(k.id) }]}
              />
            </BodyRow>
          );
        })}
        {keys.data && active.length === 0 && <p className="m-0 p-6 text-[14px] text-slate">{ty('empty')}</p>}
        </div></div>
      </Surface>
      <AsideNote>
        {ty('note')} <code className={cn(monoCls, 'text-[12px]')}>Authorization: Bearer ksw_…</code>.
      </AsideNote>
      <ChangeKeyRoleDialog target={changing} roles={roles.data ?? []} isAdmin={isFullAdmin} onClose={() => setChanging(null)} />
      <NewKeySheet open={open} onOpenChange={setOpen} roles={roles.data ?? []} onCreated={setSecret} />
    </SettingsPage>
  );
}
