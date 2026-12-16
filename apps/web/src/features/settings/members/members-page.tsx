'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Dialog, DropdownMenu, EmailIcon, Field, Input, Select, Switch, Tag, CheckIcon, DownloadIcon, PlusIcon, SearchIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { startImpersonation } from '@/lib/impersonation';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { BodyRow, FilterChip, HeadRow, RelayTabs, StatCards, Surface, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SettingsPage } from '../chrome';
import { useAction, useData, type Member, type Role } from '../security/use-s1';
import { agoLabel, moreBtnCls, MoreGlyph } from '../ws-ui';

type Invitation = { id: string; email: string; roleId: string; status: string; expiresAt: string };
/** The admin list now also says when each person was last active, whether they use two-factor, and their teams. */
type AdminMember = Member & { lastActiveAt?: string | null; twoFactor?: boolean; teamNames?: string[] };

const initialsOf = (n: string) => n.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();
const WEEK = 7 * 86_400_000;
const COLS = 'minmax(0,1.5fr) minmax(0,1.1fr) minmax(0,1fr) minmax(0,0.8fr) 84px 36px';

export function MembersPage() {
  const t = useTranslations('w20b');
  const ta = useTranslations('access');
  const locale = useLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const router = useRouter();
  const { state, refreshMe } = useAuth();
  const myMemberId = state.status === 'authenticated' ? state.me.memberships.find((m) => m.slug === getTenant())?.memberId : undefined;
  const [impTarget, setImpTarget] = useState<Member | null>(null);
  const [impReason, setImpReason] = useState('');
  const [impMinutes, setImpMinutes] = useState('30');
  const [impBusy, setImpBusy] = useState(false);
  const members = useData<AdminMember[]>('/members/admin');
  const roles = useData<Role[]>('/roles');
  const invites = useData<Invitation[]>('/invitations');
  const policy = useData<{ require2fa: boolean }>('/security/settings');
  const [open, setOpen] = useState(false);
  const [roleId, setRoleId] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.id, label: r.label }));
  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.label ?? '';
  // Invite as the workspace default role, else the least-privileged one, never "whichever is first" (that was Admin).
  const power = (r: Role) => [r.canUpdateSettings, r.canDestroyAll, r.canSoftDeleteAll, r.canUpdateAll, r.canCreateAll, r.canReadAll, r.accessAllProgrammes].filter(Boolean).length;
  const safestRole = [...(roles.data ?? [])].sort((x, y) => Number(y.isDefault) - Number(x.isDefault) || power(x) - power(y))[0]?.id ?? '';
  const chosenRole = roleId || safestRole || roleOptions[0]?.value || '';
  const [search, setSearch] = useState('');
  const pending = (invites.data ?? []).filter((i) => i.status === 'pending' || i.status === 'expired');

  const setRole = useAction((a: { id: string; roleId: string }) => api.patch(`/members/${a.id}/role`, { roleId: a.roleId }));
  const act = useAction((a: { id: string; op: 'deactivate' | 'reactivate' | 'remove' | 'reset-2fa' }) =>
    a.op === 'remove' ? api.delete(`/members/${a.id}`) : api.post(`/members/${a.id}/${a.op}`));
  const resend = useAction((id: string) => api.post(`/invitations/${id}/resend`));
  const revoke = useAction((id: string) => api.delete(`/invitations/${id}`));
  const publicLink = useAction(async (enabled: boolean) => {
    const r = await api.put<{ data: { token: string | null } }>('/invitations/public-link', { enabled, roleId: chosenRole });
    setLink(r.data.token ? `${window.location.origin}/join/${r.data.token}` : null);
  });

  const [tab, setTab] = useState<'members' | 'invites' | 'suspended'>('members');
  const [emails, setEmails] = useState<string[]>([]);
  const [draftEmail, setDraftEmail] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [twoFaFilter, setTwoFaFilter] = useState('');
  const isEmail = (x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x);
  const active = useMemo(() => (members.data ?? []).filter((m) => m.status === 'active'), [members.data]);
  const suspended = (members.data ?? []).filter((m) => m.status !== 'active');
  const teamOptions = useMemo(() => [...new Set((members.data ?? []).flatMap((m) => m.teamNames ?? []))].sort().map((n) => ({ value: n, label: n })), [members.data]);
  const now = useMemo(() => Date.now(), []);
  const list = (tab === 'suspended' ? suspended : active).filter((m) =>
    (!roleFilter || m.roleIds.includes(roleFilter)) && (!teamFilter || (m.teamNames ?? []).includes(teamFilter)) && (!twoFaFilter || (twoFaFilter === 'on') === !!m.twoFactor)
    && `${m.name} ${m.email}`.toLowerCase().includes(search.trim().toLowerCase()));

  // The four figures above the table, all counted from the admin list.
  const signedInWeek = active.filter((m) => m.lastActiveAt && now - new Date(m.lastActiveAt).getTime() < WEEK).length;
  const quiet = active.filter((m) => !m.lastActiveAt || now - new Date(m.lastActiveAt).getTime() > 2 * WEEK).length;
  const withTwoFa = active.filter((m) => m.twoFactor).length;
  const roleless = active.filter((m) => m.roleIds.length === 0);

  const addEmails = (raw: string) => {
    const found = raw.split(/[\s,;]+/).map((x) => x.trim()).filter(isEmail);
    if (found.length) setEmails((cur) => [...new Set([...cur, ...found])]);
    setDraftEmail('');
  };
  const sendInvites = useAction(async () => {
    const all = [...new Set([...emails, ...(isEmail(draftEmail.trim()) ? [draftEmail.trim()] : [])])];
    for (const e of all) await api.post('/invitations', { email: e, roleId: chosenRole });
  }, () => { setOpen(false); setEmails([]); setDraftEmail(''); notify.success(ta('members.invited')); });
  const count = emails.length + (isEmail(draftEmail.trim()) ? 1 : 0);

  const exportCsv = () => {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = [[t('members.col.person'), t('members.email'), t('members.col.role'), t('members.col.team'), t('members.col.twoFa')].map(q).join(',')];
    for (const m of list) lines.push([m.name, m.email, m.roleIds.map(roleName).join('; '), (m.teamNames ?? []).join('; '), m.twoFactor ? t('members.on') : t('members.off')].map(q).join(','));
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'members.csv'; a.click();
    URL.revokeObjectURL(url);
  };
  const ago = (iso: string | null | undefined) => (iso ? agoLabel(iso, now, { now: t('members.justNow'), min: (n) => t('members.minAgo', { n }), hour: (n) => t('members.hourAgo', { n }), day: (n) => t('members.dayAgo', { n }) }, locale) : t('members.never'));

  return (
    <SettingsPage
      wide
      title={ta('members.title')}
      description={t('members.summary', { people: active.length, invites: pending.length })}
      actions={<button type="button" className={`${relPrimary} !h-10 !rounded-control !px-4`} onClick={() => setOpen(true)}><PlusIcon size={14} aria-hidden />{ta('members.invite')}</button>}
    >
      <StatCards items={[
        { key: 'seats', label: t('members.stat.seats'), value: active.length, sub: t('members.stat.seatsSub', { count: pending.length }) },
        { key: 'week', label: t('members.stat.week'), value: signedInWeek, sub: t('members.stat.weekSub', { count: quiet }) },
        { key: '2fa', label: t('members.stat.twoFa'), value: t('members.stat.of', { n: withTwoFa, total: active.length }), sub: policy.data ? (policy.data.require2fa ? t('members.stat.twoFaRequired') : t('members.stat.twoFaOptional')) : t('members.stat.twoFaPolicy'), attention: !!policy.data?.require2fa && withTwoFa < active.length },
        { key: 'norole', label: t('members.stat.noRole'), value: roleless.length, sub: roleless.length ? t('members.stat.noRoleSub', { name: roleless[0]!.name || roleless[0]!.email }) : t('members.stat.noRoleNone'), attention: roleless.length > 0 },
      ]} />

      <RelayTabs label={ta('members.title')} value={tab} onChange={(k) => setTab(k as typeof tab)} tabs={[
        { key: 'members', label: ta('members.tabs.members'), count: active.length },
        { key: 'invites', label: ta('members.tabs.invites'), count: pending.length },
        { key: 'suspended', label: ta('members.tabs.suspended'), count: suspended.length },
      ]} />

      {tab !== 'invites' && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex h-8 w-[280px] items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)] max-sm:w-full">
              <SearchIcon size={14} aria-hidden />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('members.search')} aria-label={t('members.search')} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
            </label>
            <FilterChip label={t('members.col.role')} prefix={false} value={roleFilter} options={roleOptions} anyLabel={t('members.anyRole')} onChange={setRoleFilter} />
            <FilterChip label={t('members.col.team')} prefix={false} value={teamFilter} options={teamOptions} anyLabel={t('members.anyTeam')} onChange={setTeamFilter} />
            <FilterChip label={t('members.twoFaFilter')} prefix={false} value={twoFaFilter} options={[{ value: 'on', label: t('members.twoFaOn') }, { value: 'off', label: t('members.twoFaOff') }]} anyLabel={t('members.anyTwoFa')} onChange={setTwoFaFilter} />
            <span className="flex-1" />
            <button type="button" className={`${relBtn} !border-0 !bg-transparent`} onClick={exportCsv}><DownloadIcon size={14} aria-hidden />{t('members.export')}</button>
          </div>
          <Surface as="div" className="overflow-x-auto">
            <div role="grid" aria-label={ta('members.title')} className="min-w-[760px]">
              <HeadRow cols={COLS}>
                <span>{t('members.col.person')}</span><span>{t('members.col.role')}</span><span>{t('members.col.team')}</span><span>{t('members.col.lastActive')}</span><span>{t('members.col.twoFa')}</span><span />
              </HeadRow>
              {list.map((m) => (
                <BodyRow key={m.id} cols={COLS} min={60} className="last:border-b-0">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex size-9 flex-none items-center justify-center rounded-full bg-seg-track text-[12px] font-semibold text-slate-strong" aria-hidden>{initialsOf(m.name || m.email)}</span>
                    <span className="flex min-w-0 flex-col">
                      <Link href={`/${getTenant() ?? ''}/settings/members/${m.id}`} className="truncate text-[14px] font-semibold text-ink no-underline hover:underline">{m.name || m.email}{m.id === myMemberId ? <span className="font-normal text-slate"> · {t('members.you')}</span> : null}</Link>
                      <span className="truncate text-[12px] text-slate">{[m.jobTitle, m.email].filter(Boolean).join(' · ')}</span>
                    </span>
                  </span>
                  <span>
                    <Select
                      className="!h-8 !min-h-8 !w-full !max-w-[200px] !rounded-menu !bg-surface !px-3 !text-[13px]"
                      aria-label={ta('members.roleOf', { name: m.name || m.email })}
                      value={m.roleIds[0] ?? ''}
                      placeholder={t('members.chooseRole')}
                      options={roleOptions}
                      onValueChange={(v) => setRole.mutate({ id: m.id, roleId: v })}
                    />
                  </span>
                  <span className="truncate text-[14px] text-ink">{(m.teamNames ?? []).length ? (m.teamNames ?? []).join(', ') : <span className="text-slate">—</span>}</span>
                  <span className="text-[14px] text-ink">{ago(m.lastActiveAt)}</span>
                  <span className={`inline-flex items-center gap-1.5 text-[13px] ${m.twoFactor ? 'font-medium text-jade-text' : 'text-slate'}`}>
                    {m.twoFactor ? <><CheckIcon size={12} aria-hidden />{t('members.on')}</> : <>× {t('members.off')}</>}
                  </span>
                  <DropdownMenu
                    align="end"
                    trigger={<button type="button" aria-label={ta('members.actions')} className={moreBtnCls}><MoreGlyph /></button>}
                    items={[
                      m.status === 'active'
                        ? { label: ta('members.deactivate'), onSelect: () => act.mutate({ id: m.id, op: 'deactivate' }) }
                        : { label: ta('members.reactivate'), onSelect: () => act.mutate({ id: m.id, op: 'reactivate' }) },
                      ...(m.status === 'active' && m.id !== myMemberId ? [{ label: ta('members.impersonate'), onSelect: () => { setImpReason(''); setImpTarget(m); } }] : []),
                      { label: ta('members.reset2fa'), onSelect: () => act.mutate({ id: m.id, op: 'reset-2fa' }) },
                      { label: ta('members.remove'), danger: true, onSelect: async () => { if (await confirm({ title: ta('members.removeConfirm', { name: m.name || m.email }), danger: true })) act.mutate({ id: m.id, op: 'remove' }); } },
                    ]}
                  />
                </BodyRow>
              ))}
              {list.length === 0 && <div className="p-6 text-[14px] text-slate">{ta('members.none')}</div>}
              <div className="flex items-center justify-between gap-4 px-4 py-3 text-[13px] text-slate">
                <span>{t('members.shown', { n: list.length, total: tab === 'suspended' ? suspended.length : active.length })}</span>
              </div>
            </div>
          </Surface>
        </div>
      )}

      {tab === 'invites' && (
        <div className="flex flex-col gap-4">
          <Surface as="div">
            <div role="grid">
              <h2 className="sr-only">{ta('members.pending')}</h2>
              {pending.map((i) => (
                <BodyRow key={i.id} cols="36px minmax(0,1.6fr) minmax(0,1fr) auto" min={56} className="last:border-b-0">
                  <span aria-hidden className="inline-flex size-9 items-center justify-center rounded-full text-slate shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]"><EmailIcon size={14} /></span>
                  <span className="truncate text-[14px] font-medium">{i.email}</span>
                  <span><Tag>{roleName(i.roleId)}</Tag></span>
                  <span className="flex items-center gap-2 text-[13px] text-slate">
                    {i.status === 'expired' ? ta('members.status.expired') : ta('members.status.invited')}
                    <Button size="sm" variant="ghost" className="!text-jade-text" onClick={() => resend.mutate(i.id)}>{ta('members.resend')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>{ta('members.revoke')}</Button>
                  </span>
                </BodyRow>
              ))}
              {pending.length === 0 && <div className="p-6 text-[14px] text-slate">{ta('members.noPending')}</div>}
            </div>
          </Surface>
          <div className="flex flex-col gap-2">
            <Switch label={ta('members.publicLink')} checked={!!link} onCheckedChange={(v) => publicLink.mutate(v)} />
            {link && <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />}
          </div>
        </div>
      )}

      <Dialog open={!!impTarget} onOpenChange={(o) => { if (!o) setImpTarget(null); }} title={ta('members.impersonateTitle', { name: impTarget?.name || impTarget?.email || '' })}
        footer={<Button variant="primary" loading={impBusy} disabled={impReason.trim().length < 5} onClick={async () => {
          if (!impTarget) return;
          setImpBusy(true);
          try {
            await startImpersonation({ targetMemberId: impTarget.id, targetName: impTarget.name || impTarget.email, reason: impReason.trim(), minutes: Number(impMinutes) || 30 }, qc, refreshMe);
            setImpTarget(null);
            router.push(`/${getTenant() ?? ''}`);
          } catch (e) { notify.error(e); } finally { setImpBusy(false); }
        }}>{ta('members.impersonateStart')}</Button>}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{ta('members.impersonateHelp')}</p>
          <Field label={ta('members.impersonateReason')}>{(id) => <Input id={id} value={impReason} onChange={(e) => setImpReason(e.target.value)} />}</Field>
          <Field label={ta('members.impersonateMinutes')}>{(id) => <Input id={id} type="number" min={1} max={60} value={impMinutes} onChange={(e) => setImpMinutes(e.target.value)} />}</Field>
        </div>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen} title={ta('members.inviteTitle')} size="lg"
        footer={<Button variant="primary" loading={sendInvites.isPending} onClick={() => sendInvites.mutate()} disabled={count === 0}>{ta('members.sendInvite', { count })}</Button>}>
        <div className="flex flex-col gap-4">
          <Field label={ta('members.email')} hint={ta('members.emailHint')}>
            {(id) => (
              <div className="flex flex-wrap items-center gap-1.5 rounded-menu bg-surface p-1.5 shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
                {emails.map((e) => <Tag key={e} onRemove={() => setEmails((c) => c.filter((x) => x !== e))} removeLabel={ta('members.removeEmail', { email: e })} className="!h-[26px] !text-[13px]">{e}</Tag>)}
                <input
                  id={id}
                  type="email"
                  value={draftEmail}
                  placeholder={emails.length ? '' : ta('members.emailPlaceholder')}
                  onChange={(e) => (/[\s,;]$/.test(e.target.value) ? addEmails(e.target.value) : setDraftEmail(e.target.value))}
                  onPaste={(e) => { const text = e.clipboardData.getData('text'); if (/[\s,;]/.test(text.trim())) { e.preventDefault(); addEmails(text); } }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && draftEmail.trim()) { e.preventDefault(); addEmails(draftEmail); } }}
                  className="min-w-40 flex-1 bg-transparent px-1.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-focus"
                />
              </div>
            )}
          </Field>
          <Field label={ta('members.role')}>{(id) => <Select id={id} value={chosenRole} options={roleOptions} onValueChange={setRoleId} />}</Field>
        </div>
      </Dialog>
    </SettingsPage>
  );
}
